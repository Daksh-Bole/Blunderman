import { terminalEval, winPercentWhite } from '@blunderman/core/browser';
import { Chess } from 'chess.js';
import type { PositionAnalysis } from '@/lib/api';
import { WorkerEngine } from './engine';

/** One engine for the page, started on the first request and kept for the next. */
let engine: Promise<WorkerEngine> | null = null;

/** The browser's version of POST /api/positions/analyse: the best move and line for one position. */
export async function analysePositionInBrowser(input: string, nodes = 1_000_000): Promise<PositionAnalysis> {
  let chess: Chess;
  try {
    chess = new Chess(input);
  } catch (error) {
    throw new Error(`This position is not legal: ${(error as Error).message}`);
  }
  const fen = chess.fen();
  const terminal = terminalEval(fen);
  if (terminal) {
    return { fen, evaluation: terminal.evaluation, bestUci: null, bestSan: null, pv: [], winWhite: winPercentWhite(terminal.evaluation), depth: 0, gameOver: true };
  }
  engine ??= WorkerEngine.start();
  engine.catch(() => (engine = null));
  const result = await (await engine).analyse(fen, { nodes });
  const pv: string[] = [];
  const line = new Chess(fen);
  for (const uci of result.pv.length ? result.pv : result.bestUci ? [result.bestUci] : []) {
    try {
      pv.push(line.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san);
    } catch {
      break;
    }
  }
  return {
    fen,
    evaluation: result.evaluation,
    bestUci: result.bestUci,
    bestSan: pv[0] ?? null,
    pv: pv.slice(0, 12),
    winWhite: winPercentWhite(result.evaluation),
    depth: result.depth,
    gameOver: false,
  };
}
