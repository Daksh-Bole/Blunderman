import { Chess } from 'chess.js';
import { analyzeMoves, type AnalyzedMove, type PositionEval } from '../analysis.js';
import { CHECKMATED_CP } from '../eval.js';
import { positionKey, type ParsedGame } from '../game.js';
import type { EvalCache } from './cache.js';
import type { SearchLimits } from './protocol.js';

export interface PositionAnalyser {
  analyse(
    fen: string,
    limits: SearchLimits,
  ): Promise<{ evaluation: PositionEval['evaluation']; bestUci: string | null; depth: number; nodes: number; pv?: string[] }>;
}

export interface EvaluateOptions {
  engine: PositionAnalyser;
  limits: SearchLimits;
  cache?: EvalCache;
  /** Called after each position is searched (cache hits count as done up front). */
  onProgress?: (done: number, total: number) => void;
}

export interface EvaluateStats {
  positions: number;
  cacheHits: number;
  searched: number;
}

/** Score for positions where the game is already over, so the engine is never asked about them. */
export function terminalEval(fen: string): PositionEval | null {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  if (chess.isCheckmate()) {
    const whiteMated = chess.turn() === 'w';
    return { evaluation: { cp: whiteMated ? -CHECKMATED_CP : CHECKMATED_CP, mate: null }, bestUci: null, depth: 0, nodes: 0 };
  }
  if (chess.isStalemate() || chess.isInsufficientMaterial()) {
    return { evaluation: { cp: 0, mate: null }, bestUci: null, depth: 0, nodes: 0 };
  }
  return null;
}

const enoughWork = (cached: PositionEval, limits: SearchLimits) =>
  (limits.nodes === undefined || cached.nodes >= limits.nodes || cached.depth >= 30) &&
  (limits.depth === undefined || cached.depth >= limits.depth);

/**
 * Evaluates many positions, reusing cached results and searching the rest in
 * parallel across whatever engine (or pool) it is given.
 */
export async function evaluatePositions(
  fens: string[],
  { engine, limits, cache, onProgress }: EvaluateOptions,
): Promise<{ evals: Map<string, PositionEval>; stats: EvaluateStats }> {
  const fenByKey = new Map<string, string>();
  for (const fen of fens) {
    const key = positionKey(fen);
    if (!fenByKey.has(key)) fenByKey.set(key, fen);
  }
  const keys = [...fenByKey.keys()];
  const evals = new Map<string, PositionEval>();
  const fresh = new Map<string, PositionEval>();

  for (const key of keys) {
    const terminal = terminalEval(fenByKey.get(key)!);
    if (terminal) evals.set(key, terminal);
  }
  const cached = cache ? await cache.getMany(keys.filter((key) => !evals.has(key))) : new Map<string, PositionEval>();
  let cacheHits = 0;
  for (const [key, value] of cached) {
    if (enoughWork(value, limits)) {
      evals.set(key, value);
      cacheHits++;
    }
  }

  const todo = keys.filter((key) => !evals.has(key));
  let done = keys.length - todo.length;
  onProgress?.(done, keys.length);
  await Promise.all(
    todo.map(async (key) => {
      const result = await engine.analyse(fenByKey.get(key)!, limits);
      // Store the node budget that was asked for: the last info line Stockfish prints
      // can report fewer nodes than the search used, which would defeat the cache.
      const value: PositionEval = {
        evaluation: result.evaluation,
        bestUci: result.bestUci,
        depth: result.depth,
        nodes: Math.max(result.nodes, limits.nodes ?? 0),
      };
      evals.set(key, value);
      fresh.set(key, value);
      done++;
      onProgress?.(done, keys.length);
    }),
  );
  if (cache && fresh.size > 0) await cache.setMany(fresh);
  return { evals, stats: { positions: keys.length, cacheHits, searched: fresh.size } };
}

/** Every position a game visits, starting position included. */
export function gamePositions(game: ParsedGame): string[] {
  const first = game.moves[0];
  if (!first) return [];
  return [first.fenBefore, ...game.moves.map((move) => move.fenAfter)];
}

/** Engine-analyses a whole game and returns per-move results. */
export async function analyseGame(
  game: ParsedGame,
  options: EvaluateOptions,
): Promise<{ moves: AnalyzedMove[]; stats: EvaluateStats }> {
  const { evals, stats } = await evaluatePositions(gamePositions(game), options);
  const moves = analyzeMoves(game, (fen) => evals.get(positionKey(fen)));
  return { moves, stats };
}
