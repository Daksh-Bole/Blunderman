import type { AnalyzedMove, Color, GameResult, Moment, Puzzle, WeaknessReport } from '@blunderman/core';

export type { AnalyzedMove, Color, GameResult, Moment, Puzzle, WeaknessReport };

export type Platform = 'lichess' | 'chesscom';
export type ReportPlatform = Platform | 'demo';

export interface Player {
  id: number;
  platform: ReportPlatform;
  username: string;
  displayName: string;
  createdAt: string;
  lastImportAt: string | null;
}

export interface Counts {
  total: number;
  analysed: number;
  pending: number;
  failed: number;
}

export interface ReportResponse {
  player: Player;
  report: WeaknessReport;
  generatedAt: string;
  counts: Counts;
}

export interface GameSummary {
  /** A number for games in the database, "demo-<n>" for the static sample games. */
  id: number | string;
  source: string;
  url: string | null;
  playedAt: string | null;
  speed: string;
  playerColor: Color;
  opponentName: string;
  opponentRating: number | null;
  result: GameResult;
  score: number | null;
  openingName: string | null;
  eco: string | null;
  analysisStatus: 'pending' | 'done' | 'failed';
  accuracy: number | null;
}

export interface GameDetail extends GameSummary {
  white: { name: string; rating: number | null };
  black: { name: string; rating: number | null };
  pgn: string;
  moves: AnalyzedMove[];
}

export type JobStage = 'queued' | 'importing' | 'analysing' | 'reporting' | 'done';

export interface JobProgress {
  stage: JobStage;
  imported: number;
  analysed: number;
  total: number;
  positionsDone?: number;
  positionsTotal?: number;
}

export interface PositionAnalysis {
  fen: string;
  evaluation: { cp: number | null; mate: number | null };
  bestUci: string | null;
  bestSan: string | null;
  pv: string[];
  winWhite: number;
  depth: number;
  gameOver: boolean;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body && !(init.body instanceof FormData) ? { 'content-type': 'application/json', ...init?.headers } : init?.headers,
  });
  const text = await response.text();
  const body = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const message = (body as { error?: string } | null)?.error ?? `Request failed (${response.status})`;
    throw new ApiError(response.status, message);
  }
  return body as T;
}

export const postJson = <T>(path: string, data: unknown) => api<T>(path, { method: 'POST', body: JSON.stringify(data) });
