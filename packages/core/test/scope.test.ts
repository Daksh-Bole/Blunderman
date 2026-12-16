import { describe, expect, it } from 'vitest';
import { NO_COVERAGE, coverageAfterDownload, coversScope, gamesInScope, isReportScope, scopeCutoff, scopeRequest } from '../src/scope.js';

const NOW = Date.UTC(2026, 11, 17, 12);
const DAY = 24 * 3600 * 1000;
/** `count` games, newest first, one every `everyDays` days starting today. */
const history = (count: number, everyDays = 1) =>
  Array.from({ length: count }, (_, i) => ({ id: i, playedAt: new Date(NOW - i * everyDays * DAY).toISOString() }));

describe('report scopes', () => {
  it('knows its settings', () => {
    expect(isReportScope('last500')).toBe(true);
    expect(isReportScope('toString')).toBe(false);
    expect(scopeRequest('last100', NOW)).toEqual({ max: 100 });
    expect(new Date(scopeCutoff('months3', NOW)!).toISOString()).toBe('2026-09-17T12:00:00.000Z');
    expect(scopeRequest('months3', NOW)).toEqual({ max: 500, since: Date.UTC(2026, 8, 17, 12) });
  });

  it('picks the games each setting covers', () => {
    const games = history(700, 0.5);
    expect(gamesInScope(games, 'last100', NOW)).toHaveLength(100);
    expect(gamesInScope(games, 'last500', NOW)).toHaveLength(500);
    // Three months back from 17 December is 91 days: 183 games at two a day, counting today.
    expect(gamesInScope(games, 'months3', NOW)).toHaveLength(183);
    // A busy player is capped at 500 games for three months.
    expect(gamesInScope(history(2000, 0.1), 'months3', NOW)).toHaveLength(500);
  });

  it('knows nothing before the first download', () => {
    expect(coversScope(NO_COVERAGE, [], 'last100', NOW)).toBe(false);
  });

  it('marks the whole history stored when a player has fewer games than asked for', () => {
    const games = history(60);
    const coverage = coverageAfterDownload(NO_COVERAGE, null, games, { max: 100 });
    expect(coverage).toEqual({ complete: true, since: 0 });
    expect(coversScope(coverage, games, 'last500', NOW)).toBe(true);
    expect(coversScope(coverage, games, 'months3', NOW)).toBe(true);
  });

  it('shows the last 100 from a download of 500, but not the reverse', () => {
    const games = history(500, 0.1);
    const coverage = coverageAfterDownload(NO_COVERAGE, null, games, { max: 500 });
    expect(coversScope(coverage, games, 'last100', NOW)).toBe(true);
    // 500 games in 50 days: three months is capped at 500 games, so those are enough.
    expect(coversScope(coverage, games, 'months3', NOW)).toBe(true);

    const fewer = history(100, 0.5);
    const small = coverageAfterDownload(NO_COVERAGE, null, fewer, { max: 100 });
    expect(coversScope(small, fewer, 'last500', NOW)).toBe(false);
    // 100 games in 50 days: three months reaches further back than what is stored.
    expect(coversScope(small, fewer, 'months3', NOW)).toBe(false);
  });

  it('covers three months when the last 100 reach back further than that', () => {
    const games = history(100, 2);
    const coverage = coverageAfterDownload(NO_COVERAGE, null, games, { max: 100 });
    expect(coversScope(coverage, games, 'months3', NOW)).toBe(true);
  });

  it('covers three months after downloading them, even with few games', () => {
    const request = scopeRequest('months3', NOW);
    const games = history(30, 2);
    const coverage = coverageAfterDownload(NO_COVERAGE, null, games, request);
    expect(coverage).toEqual({ complete: false, since: request.since });
    expect(coversScope(coverage, games, 'months3', NOW)).toBe(true);
    expect(coversScope(coverage, games, 'last100', NOW)).toBe(false);
  });

  it('extends coverage when a download reaches the newest stored game', () => {
    const older = history(100).map((g) => ({ ...g, playedAt: new Date(Date.parse(g.playedAt) - 10 * DAY).toISOString() }));
    const before = coverageAfterDownload(NO_COVERAGE, null, older, { max: 100 });
    const newest = Date.parse(older[0]!.playedAt);
    // Five new games since then, fetched with since = newest stored + 1 s.
    const fresh = history(5);
    const after = coverageAfterDownload(before, newest, fresh, { max: 100, since: newest + 1000 });
    expect(after.since).toBe(before.since);
    expect(coversScope(after, [...fresh, ...older], 'last100', NOW)).toBe(true);
  });

  it('starts over when too many new games leave a gap', () => {
    const older = history(100).map((g) => ({ ...g, playedAt: new Date(Date.parse(g.playedAt) - 300 * DAY).toISOString() }));
    const before = coverageAfterDownload(NO_COVERAGE, null, older, { max: 100 });
    const fresh = history(100);
    const after = coverageAfterDownload(before, Date.parse(older[0]!.playedAt), fresh, { max: 100 });
    expect(after).toEqual({ complete: false, since: Date.parse(fresh.at(-1)!.playedAt) });
  });
});
