import { Chess } from 'chess.js';
import type { Color, Evaluation } from './eval.js';
import { PgnError, parseClockComment, parseEvalComment, parseTimeControl, readPgn, type TimeControl } from './pgn.js';

export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';

export const STANDARD_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export interface ParsedMove {
  /** 1-based half-move number within this game. */
  ply: number;
  moveNumber: number;
  color: Color;
  san: string;
  /** Long algebraic form, e.g. "e2e4" or "e7e8q". */
  uci: string;
  fenBefore: string;
  fenAfter: string;
  /** Clock left after the move, when the PGN records it. */
  clockMs: number | null;
  /** Clock the mover had while thinking about this move, when known. */
  timeLeftBeforeMs: number | null;
  /** An evaluation that came with the PGN (Lichess adds these for analysed games). */
  pgnEval: Evaluation | null;
}

export interface ParsedGame {
  headers: Record<string, string>;
  startFen: string;
  timeControl: TimeControl | null;
  moves: ParsedMove[];
  result: GameResult;
}

function normalizeResult(value: string | null | undefined): GameResult {
  if (value === '1-0' || value === '0-1' || value === '1/2-1/2') return value;
  return '*';
}

/** Reads a PGN and replays every move, recording the position before and after each one. */
export function parseGame(pgn: string): ParsedGame {
  const record = readPgn(pgn);
  const startFen = record.headers.FEN?.trim() || STANDARD_START_FEN;
  const timeControl = parseTimeControl(record.headers.TimeControl);

  let chess: Chess;
  try {
    chess = new Chess(startFen);
  } catch (error) {
    throw new PgnError(`Invalid starting position: ${(error as Error).message}`);
  }

  const lastClock: Record<Color, number | null> = {
    w: timeControl ? timeControl.initial * 1000 : null,
    b: timeControl ? timeControl.initial * 1000 : null,
  };
  const moves: ParsedMove[] = [];
  const startMoveNumber = Number(startFen.split(' ')[5] ?? 1) || 1;
  const startColor = (startFen.split(' ')[1] ?? 'w') as Color;

  record.moves.forEach((token, index) => {
    const ply = index + 1;
    let move;
    try {
      move = chess.move(token.san, { strict: false });
    } catch {
      throw new PgnError(`Illegal move "${token.san}" at ply ${ply}`, ply);
    }
    const clockMs = parseClockComment(token.comment);
    const halfMovesFromStart = index + (startColor === 'b' ? 1 : 0);
    moves.push({
      ply,
      moveNumber: startMoveNumber + Math.floor(halfMovesFromStart / 2),
      color: move.color,
      san: move.san,
      uci: move.lan,
      fenBefore: move.before,
      fenAfter: move.after,
      clockMs,
      timeLeftBeforeMs: lastClock[move.color],
      pgnEval: parseEvalComment(token.comment),
    });
    if (clockMs !== null) lastClock[move.color] = clockMs;
  });

  return {
    headers: record.headers,
    startFen,
    timeControl,
    moves,
    result: normalizeResult(record.result),
  };
}

/** Converts a move in long algebraic form to SAN in the given position, or null if it is illegal. */
export function uciToSan(fen: string, uci: string): string | null {
  try {
    const chess = new Chess(fen);
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return move.san;
  } catch {
    return null;
  }
}

/** Cache key for a position: placement, side to move, castling rights and en passant square. */
export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export function sideToMove(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

export function scoreFor(result: GameResult, color: Color): number | null {
  if (result === '1/2-1/2') return 0.5;
  if (result === '1-0') return color === 'w' ? 1 : 0;
  if (result === '0-1') return color === 'b' ? 1 : 0;
  return null;
}
