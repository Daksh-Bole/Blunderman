import { CHECKMATED_CP, type Evaluation } from '../eval.js';

/*
 * The parts of talking to a UCI engine that don't depend on how the engine runs, shared
 * by the Node engine process (uci.ts) and the web app's engine in a Web Worker.
 */

export interface SearchLimits {
  nodes?: number;
  depth?: number;
  movetimeMs?: number;
}

export interface EngineResult {
  /** From White's point of view. */
  evaluation: Evaluation;
  bestUci: string | null;
  pv: string[];
  depth: number;
  nodes: number;
}

/** Anything that can analyse a position: the real engine or a test double. */
export interface Analyser {
  analyse(fen: string, limits: SearchLimits): Promise<EngineResult>;
  quit(): Promise<void>;
}

export interface InfoLine {
  cp?: number;
  mate?: number;
  depth?: number;
  nodes?: number;
  pv?: string[];
}

/** Reads the last complete score from an `info` line, in the side-to-move's view. */
export function parseInfoLine(line: string): InfoLine | null {
  if (!line.startsWith('info ') || !line.includes(' score ')) return null;
  if (line.includes(' lowerbound') || line.includes(' upperbound')) return null;
  const tokens = line.split(/\s+/);
  const out: InfoLine = {};
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const next = tokens[i + 1];
    if (token === 'depth' && next) out.depth = Number(next);
    else if (token === 'nodes' && next) out.nodes = Number(next);
    else if (token === 'score' && next === 'cp') out.cp = Number(tokens[i + 2]);
    else if (token === 'score' && next === 'mate') out.mate = Number(tokens[i + 2]);
    else if (token === 'pv') {
      out.pv = tokens.slice(i + 1);
      break;
    }
  }
  return out;
}

/** The UCI `go` command for these limits. */
export function goCommand(limits: SearchLimits): string {
  const go = ['go'];
  if (limits.nodes) go.push('nodes', String(limits.nodes));
  if (limits.depth) go.push('depth', String(limits.depth));
  if (limits.movetimeMs) go.push('movetime', String(limits.movetimeMs));
  if (go.length === 1) go.push('depth', '12');
  return go.join(' ');
}

/**
 * The result of a finished search, from its `bestmove` line and the last scored `info`
 * line, with the score turned round to White's point of view.
 */
export function searchResult(fen: string, bestmoveLine: string, info: InfoLine | null): EngineResult {
  const best = bestmoveLine.split(/\s+/)[1];
  const last: InfoLine = info ?? {};
  const sign = fen.split(' ')[1] !== 'b' ? 1 : -1;
  let evaluation: Evaluation;
  if (last.mate !== undefined) {
    // "mate 0" means the side to move is already checkmated.
    evaluation = last.mate === 0 ? { cp: sign * -CHECKMATED_CP, mate: null } : { cp: null, mate: sign * last.mate };
  } else {
    evaluation = { cp: sign * (last.cp ?? 0), mate: null };
  }
  return {
    evaluation,
    bestUci: best && best !== '(none)' ? best : null,
    pv: last.pv ?? [],
    depth: last.depth ?? 0,
    nodes: last.nodes ?? 0,
  };
}
