import {
  classifyMove,
  gameAccuracy,
  moveAccuracy,
  winPercent,
  winPercentWhite,
  type Color,
  type Evaluation,
  type MoveLabel,
} from './eval.js';
import { positionKey, uciToSan, type GameResult, type ParsedGame } from './game.js';
import { phaseOf, type Phase } from './phases.js';

/** What the engine found for one position. */
export interface PositionEval {
  /** From White's point of view. */
  evaluation: Evaluation;
  /** Engine's best move in long algebraic form; null when the game is over. */
  bestUci: string | null;
  depth: number;
  nodes: number;
}

export interface AnalyzedMove {
  ply: number;
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  clockMs: number | null;
  timeLeftBeforeMs: number | null;
  /** Both from White's point of view. */
  evalBefore: Evaluation;
  evalAfter: Evaluation;
  bestUci: string | null;
  bestSan: string | null;
  /** The mover's win chance before and after the move, 0 to 100. */
  winBefore: number;
  winAfter: number;
  winLoss: number;
  accuracy: number;
  label: MoveLabel;
  phase: Phase;
}

export type EvalLookup = (fen: string) => PositionEval | undefined;

/** Turns a parsed game plus engine results for its positions into per-move analysis. */
export function analyzeMoves(game: ParsedGame, lookup: EvalLookup): AnalyzedMove[] {
  return game.moves.map((move) => {
    const before = lookup(move.fenBefore);
    const after = lookup(move.fenAfter);
    if (!before || !after) {
      throw new Error(`Missing engine evaluation for ply ${move.ply} (${positionKey(before ? move.fenAfter : move.fenBefore)})`);
    }
    const winBefore = winPercent(before.evaluation, move.color);
    const winAfter = winPercent(after.evaluation, move.color);
    const winLoss = Math.max(0, winBefore - winAfter);
    const playedBest = before.bestUci !== null && before.bestUci === move.uci;
    return {
      ply: move.ply,
      moveNumber: move.moveNumber,
      color: move.color,
      san: move.san,
      uci: move.uci,
      fenBefore: move.fenBefore,
      fenAfter: move.fenAfter,
      clockMs: move.clockMs,
      timeLeftBeforeMs: move.timeLeftBeforeMs,
      evalBefore: before.evaluation,
      evalAfter: after.evaluation,
      bestUci: before.bestUci,
      bestSan: before.bestUci ? uciToSan(move.fenBefore, before.bestUci) : null,
      winBefore,
      winAfter,
      winLoss,
      accuracy: moveAccuracy(winBefore, winAfter),
      label: classifyMove(winLoss, playedBest),
      phase: phaseOf(move.ply, move.fenBefore),
    };
  });
}

/** Game accuracy for each side from analysed moves. */
export function accuracyFromMoves(moves: AnalyzedMove[]): Record<Color, number | null> {
  const first = moves[0];
  if (!first) return { w: null, b: null };
  const wins = [winPercentWhite(first.evalBefore), ...moves.map((m) => winPercentWhite(m.evalAfter))];
  return gameAccuracy(wins, first.color);
}

/** One analysed game, seen from the player the report is about. */
export interface AnalyzedGame {
  id: string;
  url?: string | null;
  playedAt?: string | null;
  playerColor: Color;
  result: GameResult;
  eco?: string | null;
  openingName?: string | null;
  speed?: string | null;
  opponentName?: string | null;
  opponentRating?: number | null;
  /** The player's game accuracy; computed from the moves when missing. */
  accuracy?: number | null;
  moves: AnalyzedMove[];
}
