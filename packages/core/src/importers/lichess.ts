import type { GameResult } from '../game.js';
import { readPgn } from '../pgn.js';
import { fetchWithRetry } from './http.js';
import { readNdjson } from './ndjson.js';
import { DEFAULT_USER_AGENT, type ImportOptions, type ImportedGame, type PlayerInfo, type Speed } from './types.js';

/** The fields Blunderman reads from Lichess's game export (application/x-ndjson). */
export interface LichessGameJson {
  id: string;
  rated?: boolean;
  variant?: string;
  speed?: string;
  status?: string;
  createdAt?: number;
  lastMoveAt?: number;
  winner?: 'white' | 'black';
  players?: {
    white?: LichessPlayerJson;
    black?: LichessPlayerJson;
  };
  opening?: { eco?: string; name?: string };
  clock?: { initial: number; increment: number };
  pgn?: string;
}

interface LichessPlayerJson {
  user?: { name?: string; id?: string };
  rating?: number;
  aiLevel?: number;
}

const UNFINISHED = new Set(['created', 'started', 'aborted', 'noStart', 'unknownFinish']);
const SPEEDS = new Set<Speed>(['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence']);

export const LICHESS_BASE_URL = 'https://lichess.org';

function player(json: LichessPlayerJson | undefined): PlayerInfo {
  if (json?.aiLevel) return { name: `Stockfish level ${json.aiLevel}`, rating: null };
  return { name: json?.user?.name ?? 'Anonymous', rating: json?.rating ?? null };
}

/** Maps one exported game to Blunderman's format, or null if it should be skipped. */
export function mapLichessGame(json: LichessGameJson): ImportedGame | null {
  if (!json.pgn || (json.variant && json.variant !== 'standard')) return null;
  if (json.status && UNFINISHED.has(json.status)) return null;
  const result: GameResult = json.winner === 'white' ? '1-0' : json.winner === 'black' ? '0-1' : '1/2-1/2';
  const headers = readPgn(json.pgn).headers;
  const speed = (json.speed && SPEEDS.has(json.speed as Speed) ? json.speed : 'unknown') as Speed;
  const timestamp = json.createdAt ?? json.lastMoveAt;
  return {
    source: 'lichess',
    sourceId: json.id,
    url: `${LICHESS_BASE_URL}/${json.id}`,
    playedAt: timestamp ? new Date(timestamp).toISOString() : null,
    rated: json.rated ?? false,
    speed,
    timeControl: json.clock ? { initial: json.clock.initial, increment: json.clock.increment } : null,
    white: player(json.players?.white),
    black: player(json.players?.black),
    result,
    eco: json.opening?.eco ?? headers.ECO ?? null,
    openingName: json.opening?.name ?? headers.Opening ?? null,
    pgn: json.pgn,
  };
}

/**
 * Streams a user's finished standard games from Lichess, newest first.
 * Uses the documented export endpoint with clocks, evals and openings included.
 */
export async function* importLichessGames(username: string, options: ImportOptions = {}): AsyncGenerator<ImportedGame> {
  const { max = 100, since, fetch: fetchFn = fetch, userAgent = DEFAULT_USER_AGENT, signal, sleep } = options;
  const params = new URLSearchParams({
    max: String(max),
    clocks: 'true',
    evals: 'true',
    opening: 'true',
    pgnInJson: 'true',
    finished: 'true',
  });
  if (since !== undefined) params.set('since', String(since));
  const url = `${LICHESS_BASE_URL}/api/games/user/${encodeURIComponent(username)}?${params}`;
  const response = await fetchWithRetry(
    fetchFn,
    url,
    { headers: { Accept: 'application/x-ndjson', ...(userAgent ? { 'User-Agent': userAgent } : {}) }, signal },
    { sleep },
  );
  if (!response.body) return;
  let count = 0;
  for await (const json of readNdjson<LichessGameJson>(response.body)) {
    const game = mapLichessGame(json);
    if (!game) continue;
    yield game;
    if (++count >= max) break;
  }
}
