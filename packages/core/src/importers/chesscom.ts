import type { GameResult } from '../game.js';
import { openingNameFromChessComUrl } from '../openings.js';
import { parseTimeControl, readPgn } from '../pgn.js';
import { fetchWithRetry } from './http.js';
import { DEFAULT_USER_AGENT, type ImportOptions, type ImportedGame, type Speed } from './types.js';

/** The fields Blunderman reads from a Chess.com monthly archive. */
export interface ChessComGameJson {
  url: string;
  uuid?: string;
  pgn?: string;
  time_control?: string;
  time_class?: string;
  end_time?: number;
  rated?: boolean;
  rules?: string;
  eco?: string;
  white: { username: string; rating?: number; result: string };
  black: { username: string; rating?: number; result: string };
}

export const CHESSCOM_BASE_URL = 'https://api.chess.com/pub';

const SPEED_BY_CLASS: Record<string, Speed> = {
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  daily: 'daily',
};

function resultOf(game: ChessComGameJson): GameResult {
  if (game.white.result === 'win') return '1-0';
  if (game.black.result === 'win') return '0-1';
  return '1/2-1/2';
}

export function mapChessComGame(game: ChessComGameJson): ImportedGame | null {
  if (!game.pgn || (game.rules && game.rules !== 'chess')) return null;
  const headers = readPgn(game.pgn).headers;
  const openingUrl = game.eco ?? headers.ECOUrl ?? null;
  return {
    source: 'chesscom',
    sourceId: game.uuid ?? game.url,
    url: game.url,
    playedAt: game.end_time ? new Date(game.end_time * 1000).toISOString() : null,
    rated: game.rated ?? false,
    speed: SPEED_BY_CLASS[game.time_class ?? ''] ?? 'unknown',
    timeControl: parseTimeControl(game.time_control),
    white: { name: game.white.username, rating: game.white.rating ?? null },
    black: { name: game.black.username, rating: game.black.rating ?? null },
    result: resultOf(game),
    eco: headers.ECO ?? null,
    openingName: openingNameFromChessComUrl(openingUrl),
    pgn: game.pgn,
  };
}

/**
 * Yields a user's standard chess games from Chess.com, newest first. The API
 * publishes one archive per month, so this walks the archives backwards and
 * requests them one at a time, as Chess.com asks API clients to do.
 */
export async function* importChessComGames(username: string, options: ImportOptions = {}): AsyncGenerator<ImportedGame> {
  const { max = 100, since, fetch: fetchFn = fetch, userAgent = DEFAULT_USER_AGENT, signal, sleep } = options;
  const init = { headers: { Accept: 'application/json', ...(userAgent ? { 'User-Agent': userAgent } : {}) }, signal };
  const user = encodeURIComponent(username.toLowerCase());
  const archivesResponse = await fetchWithRetry(fetchFn, `${CHESSCOM_BASE_URL}/player/${user}/games/archives`, init, {
    sleep,
  });
  const { archives = [] } = (await archivesResponse.json()) as { archives?: string[] };

  let count = 0;
  for (const archiveUrl of [...archives].reverse()) {
    const monthEnd = archiveMonthEnd(archiveUrl);
    if (since !== undefined && monthEnd !== null && monthEnd <= since) break;
    const response = await fetchWithRetry(fetchFn, archiveUrl, init, { sleep });
    const { games = [] } = (await response.json()) as { games?: ChessComGameJson[] };
    const newestFirst = [...games].sort((a, b) => (b.end_time ?? 0) - (a.end_time ?? 0));
    for (const json of newestFirst) {
      if (since !== undefined && (json.end_time ?? 0) * 1000 < since) continue;
      const game = mapChessComGame(json);
      if (!game) continue;
      yield game;
      if (++count >= max) return;
    }
  }
}

/** End of the month an archive URL like ".../games/2026/11" covers, in ms. */
function archiveMonthEnd(url: string): number | null {
  const match = /\/games\/(\d{4})\/(\d{2})$/.exec(url);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]), 1);
}
