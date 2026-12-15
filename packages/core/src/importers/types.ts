import type { GameResult } from '../game.js';
import type { TimeControl } from '../pgn.js';

export type Platform = 'lichess' | 'chesscom';
export type GameSource = Platform | 'scan' | 'demo';

export type Speed = 'ultraBullet' | 'bullet' | 'blitz' | 'rapid' | 'classical' | 'correspondence' | 'daily' | 'unknown';

export interface PlayerInfo {
  name: string;
  rating: number | null;
}

/** A finished game from any source, before engine analysis. */
export interface ImportedGame {
  source: GameSource;
  /** Lichess game id, Chess.com game uuid or url, or a generated id for scans. */
  sourceId: string;
  url: string | null;
  playedAt: string | null;
  rated: boolean;
  speed: Speed;
  timeControl: TimeControl | null;
  white: PlayerInfo;
  black: PlayerInfo;
  result: GameResult;
  eco: string | null;
  openingName: string | null;
  pgn: string;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ImportOptions {
  /** Most recent games to return. */
  max?: number;
  /** Only games played at or after this time (ms since epoch). */
  since?: number;
  fetch?: FetchLike;
  /** Sent as User-Agent. Pass an empty string in browsers, which send their own. */
  userAgent?: string;
  signal?: AbortSignal;
  /** Injectable sleep, so retry tests don't wait. */
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_USER_AGENT = 'Blunderman/0.1 (+https://github.com/Daksh-Bole/Blunderman)';
