import { describe, expect, it, vi } from 'vitest';
import {
  HttpError,
  fetchWithRetry,
  importChessComGames,
  importLichessGames,
  readNdjson,
  type FetchLike,
} from '../src/index.js';
import { OPERA_GAME } from './fixtures.js';

const pgnWithClocks = `[Event "Rated blitz game"]
[White "dakshraj"]
[Black "opponent"]
[Result "0-1"]
[ECO "B12"]
[Opening "Caro-Kann Defense: Advance Variation"]
[TimeControl "180+2"]

1. e4 { [%clk 0:03:00] } 1... c6 { [%clk 0:03:00] } 2. d4 { [%clk 0:03:01] } 2... d5 { [%clk 0:03:01] } 0-1`;

/** A body that arrives in awkward chunks, splitting lines mid-object like a real network stream. */
function chunkedBody(text: string, chunkSize = 37): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
}

describe('readNdjson', () => {
  it('reassembles lines split across chunks', async () => {
    const lines = [{ a: 1 }, { b: 'two' }, { c: [3] }].map((o) => JSON.stringify(o)).join('\n');
    const out = [];
    for await (const item of readNdjson(chunkedBody(lines, 5))) out.push(item);
    expect(out).toEqual([{ a: 1 }, { b: 'two' }, { c: [3] }]);
  });
});

describe('fetchWithRetry', () => {
  it('waits as long as a 429 asks, then retries', async () => {
    const responses = [new Response('slow down', { status: 429, headers: { 'Retry-After': '2' } }), new Response('ok')];
    const fetchFn = vi.fn<FetchLike>(async () => responses.shift()!);
    const sleep = vi.fn(async () => undefined);
    const response = await fetchWithRetry(fetchFn, 'https://example.test', {}, { sleep });
    expect(await response.text()).toBe('ok');
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('fails at once on a 404', async () => {
    const fetchFn: FetchLike = async () => new Response('missing', { status: 404 });
    await expect(fetchWithRetry(fetchFn, 'https://example.test/x')).rejects.toBeInstanceOf(HttpError);
  });

  it('gives up after the retry budget on server errors', async () => {
    const fetchFn = vi.fn<FetchLike>(async () => new Response('boom', { status: 503 }));
    await expect(fetchWithRetry(fetchFn, 'https://example.test', {}, { retries: 2, sleep: async () => undefined })).rejects.toMatchObject({
      status: 503,
    });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});

describe('importLichessGames', () => {
  const lines = [
    {
      id: 'abcd1234',
      rated: true,
      variant: 'standard',
      speed: 'blitz',
      status: 'resign',
      createdAt: Date.UTC(2026, 11, 10, 18, 30),
      winner: 'black',
      players: { white: { user: { name: 'dakshraj' }, rating: 1650 }, black: { user: { name: 'opponent' }, rating: 1702 } },
      opening: { eco: 'B12', name: 'Caro-Kann Defense: Advance Variation' },
      clock: { initial: 180, increment: 2 },
      pgn: pgnWithClocks,
    },
    { id: 'chess960', variant: 'chess960', status: 'mate', pgn: OPERA_GAME },
    { id: 'aborted1', variant: 'standard', status: 'aborted', pgn: '*' },
    {
      id: 'vsai0001',
      variant: 'standard',
      speed: 'rapid',
      status: 'mate',
      winner: 'white',
      players: { white: { user: { name: 'dakshraj' }, rating: 1650 }, black: { aiLevel: 3 } },
      pgn: OPERA_GAME,
    },
  ];
  const ndjson = lines.map((line) => JSON.stringify(line)).join('\n') + '\n';

  it('requests the export with clocks, evals and openings, and maps games', async () => {
    let requested = '';
    let accept = '';
    const fetchFn: FetchLike = async (url, init) => {
      requested = url;
      accept = new Headers(init?.headers).get('accept') ?? '';
      return new Response(chunkedBody(ndjson));
    };
    const games = [];
    for await (const game of importLichessGames('dakshraj', { max: 50, fetch: fetchFn })) games.push(game);

    const url = new URL(requested);
    expect(url.pathname).toBe('/api/games/user/dakshraj');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ max: '50', clocks: 'true', evals: 'true', opening: 'true', pgnInJson: 'true' });
    expect(accept).toBe('application/x-ndjson');

    expect(games.map((g) => g.sourceId)).toEqual(['abcd1234', 'vsai0001']);
    expect(games[0]).toMatchObject({
      source: 'lichess',
      url: 'https://lichess.org/abcd1234',
      playedAt: '2026-12-10T18:30:00.000Z',
      speed: 'blitz',
      result: '0-1',
      white: { name: 'dakshraj', rating: 1650 },
      timeControl: { initial: 180, increment: 2 },
      openingName: 'Caro-Kann Defense: Advance Variation',
    });
    expect(games[1]!.black).toEqual({ name: 'Stockfish level 3', rating: null });
  });

  it('stops after max games', async () => {
    const fetchFn: FetchLike = async () => new Response(chunkedBody(ndjson));
    const games = [];
    for await (const game of importLichessGames('dakshraj', { max: 1, fetch: fetchFn })) games.push(game);
    expect(games).toHaveLength(1);
  });
});

describe('importChessComGames', () => {
  const base = 'https://api.chess.com/pub/player/dakshraj/games';
  const game = (n: number, endTime: number, rules = 'chess') => ({
    url: `https://www.chess.com/game/live/${n}`,
    uuid: `uuid-${n}`,
    pgn: pgnWithClocks,
    time_control: '180+2',
    time_class: 'blitz',
    end_time: endTime,
    rated: true,
    rules,
    eco: 'https://www.chess.com/openings/Caro-Kann-Defense-Advance-Variation-3...c5',
    white: { username: 'Dakshraj', rating: 1500, result: 'resigned' },
    black: { username: 'Opponent', rating: 1520, result: 'win' },
  });
  const at = (month: number, day: number, hour = 12) => Date.UTC(2026, month - 1, day, hour) / 1000;
  const routes: Record<string, unknown> = {
    [`${base}/archives`]: { archives: [`${base}/2026/10`, `${base}/2026/11`, `${base}/2026/12`] },
    [`${base}/2026/12`]: { games: [game(1, at(12, 3)), game(2, at(12, 9)), game(3, at(12, 5), 'chess960')] },
    [`${base}/2026/11`]: { games: [game(4, at(11, 20))] },
    [`${base}/2026/10`]: { games: [game(5, at(10, 11))] },
  };
  const requested: string[] = [];
  const fetchFn: FetchLike = async (url) => {
    requested.push(url);
    const body = routes[url];
    return body ? Response.json(body) : new Response('not found', { status: 404 });
  };

  it('walks monthly archives newest first and maps games', async () => {
    const games = [];
    for await (const g of importChessComGames('Dakshraj', { max: 3, fetch: fetchFn })) games.push(g);
    expect(games.map((g) => g.sourceId)).toEqual(['uuid-2', 'uuid-1', 'uuid-4']);
    expect(requested).not.toContain(`${base}/2026/10`);
    expect(games[0]).toMatchObject({
      source: 'chesscom',
      result: '0-1',
      speed: 'blitz',
      timeControl: { initial: 180, increment: 2 },
      openingName: 'Caro Kann Defense Advance Variation',
      white: { name: 'Dakshraj', rating: 1500 },
    });
  });

  it('skips archives older than `since`', async () => {
    requested.length = 0;
    const games = [];
    for await (const g of importChessComGames('dakshraj', { since: Date.UTC(2026, 11, 1), fetch: fetchFn })) games.push(g);
    expect(games.map((g) => g.sourceId)).toEqual(['uuid-2', 'uuid-1']);
    expect(requested).not.toContain(`${base}/2026/11`);
  });
});
