/**
 * Which games a report covers: the last 100, the last 500, or those played in the last
 * three months (at most 500, to keep the analysis to minutes).
 *
 * Games are stored as they are analysed, so switching between settings should not mean
 * downloading again when the games are already there. A player's stored games are known
 * to be complete from some moment up to the latest download (`HistoryCoverage`); a
 * setting can be shown straight away when that stretch holds all the games it needs.
 */
export type ReportScope = 'last100' | 'last500' | 'months3';

export interface ScopeDefinition {
  id: ReportScope;
  label: string;
  /** At most this many games, newest first. */
  max: number;
  /** Only games from the last this many months, or null to count games instead. */
  months: number | null;
}

export const REPORT_SCOPES: Record<ReportScope, ScopeDefinition> = {
  last100: { id: 'last100', label: 'Last 100 games', max: 100, months: null },
  last500: { id: 'last500', label: 'Last 500 games', max: 500, months: null },
  months3: { id: 'months3', label: 'Last 3 months', max: 500, months: 3 },
};

export const DEFAULT_SCOPE: ReportScope = 'last100';

export const isReportScope = (value: unknown): value is ReportScope => typeof value === 'string' && Object.hasOwn(REPORT_SCOPES, value);

type Dated = { playedAt?: string | Date | null };

/** When a game was played, in ms; games with no date count as the oldest. */
const timeOf = (value: string | Date | null | undefined) => {
  if (value === null || value === undefined) return -Infinity;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(time) ? -Infinity : time;
};

/** The earliest moment a scope reaches back to, in ms, or null for scopes counted in games. */
export function scopeCutoff(scope: ReportScope, now: number = Date.now()): number | null {
  const months = REPORT_SCOPES[scope].months;
  if (months === null) return null;
  const date = new Date(now);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.getTime();
}

/** The download a scope needs: at most `max` games, none played before `since`. */
export function scopeRequest(scope: ReportScope, now: number = Date.now()): { max: number; since?: number } {
  const since = scopeCutoff(scope, now);
  return since === null ? { max: REPORT_SCOPES[scope].max } : { max: REPORT_SCOPES[scope].max, since };
}

/** The games a scope covers, from a list sorted newest first. */
export function gamesInScope<T extends Dated>(games: T[], scope: ReportScope, now: number = Date.now()): T[] {
  const cutoff = scopeCutoff(scope, now);
  const recent = cutoff === null ? games : games.filter((game) => timeOf(game.playedAt) >= cutoff);
  return recent.slice(0, REPORT_SCOPES[scope].max);
}

/** What is known about a player's stored games: every game played at or after `since` (ms) is stored, or all of them are. */
export interface HistoryCoverage {
  complete: boolean;
  since: number | null;
}

export const NO_COVERAGE: HistoryCoverage = { complete: false, since: null };

/** Whether the stored games (newest first) can show a scope without downloading more. */
export function coversScope(coverage: HistoryCoverage, games: Dated[], scope: ReportScope, now: number = Date.now()): boolean {
  if (coverage.complete) return true;
  if (coverage.since === null) return false;
  const cutoff = scopeCutoff(scope, now);
  if (cutoff !== null && coverage.since <= cutoff) return true;
  // Otherwise the scope must fill up from games inside the stretch known to be complete.
  const from = Math.max(coverage.since, cutoff ?? -Infinity);
  return games.filter((game) => timeOf(game.playedAt) >= from).length >= REPORT_SCOPES[scope].max;
}

/**
 * Coverage after a download that asked for at most `request.max` games played at or after
 * `request.since`, newest first. A download that returned fewer games than it asked for
 * reached as far back as it was allowed to; one that hit its limit reached its oldest
 * game. It extends what was known before only if it reached back to the newest game that
 * was already stored; otherwise there may be a gap, and only the new stretch is known.
 */
export function coverageAfterDownload(
  before: HistoryCoverage,
  newestStoredBefore: number | null,
  downloaded: Dated[],
  request: { max: number; since?: number },
): HistoryCoverage {
  const exhausted = downloaded.length < request.max;
  if (exhausted && request.since === undefined) return { complete: true, since: 0 };
  const reach = exhausted ? request.since! : timeOf(downloaded.at(-1)!.playedAt);
  const joins = before.since !== null && newestStoredBefore !== null && reach <= newestStoredBefore + 1000;
  if (joins) return { complete: before.complete, since: Math.min(reach, before.since!) };
  return { complete: false, since: reach };
}
