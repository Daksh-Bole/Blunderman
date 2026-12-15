import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { CHECKMATED_CP, type Evaluation } from '../eval.js';

export interface EngineOptions {
  /** Path to a UCI engine binary, e.g. /usr/games/stockfish. */
  path: string;
  args?: string[];
  threads?: number;
  hashMb?: number;
  /** Fail a single search that takes longer than this. */
  searchTimeoutMs?: number;
}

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

interface Waiter {
  match: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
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

/** A Stockfish (or any UCI engine) process, used for one search at a time. */
export class UciEngine implements Analyser {
  private readonly waiters: Waiter[] = [];
  private lastInfo: InfoLine | null = null;
  private exited = false;
  private busy: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly process: ChildProcessWithoutNullStreams,
    private readonly options: EngineOptions,
  ) {
    const lines = createInterface({ input: process.stdout });
    lines.on('line', (line) => this.onLine(line));
    process.on('exit', () => {
      this.exited = true;
      for (const waiter of this.waiters.splice(0)) waiter.reject(new Error('Engine process exited'));
    });
    process.on('error', (error) => {
      for (const waiter of this.waiters.splice(0)) waiter.reject(error);
    });
  }

  static async start(options: EngineOptions): Promise<UciEngine> {
    const child = spawn(options.path, options.args ?? [], { stdio: ['pipe', 'pipe', 'pipe'] });
    const engine = new UciEngine(child, options);
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve());
      child.once('error', reject);
    });
    engine.send('uci');
    await engine.waitFor((line) => line === 'uciok', 10_000);
    engine.send(`setoption name Threads value ${options.threads ?? 1}`);
    engine.send(`setoption name Hash value ${options.hashMb ?? 32}`);
    await engine.ready();
    return engine;
  }

  private onLine(line: string): void {
    const info = parseInfoLine(line);
    if (info) this.lastInfo = info;
    const index = this.waiters.findIndex((waiter) => waiter.match(line));
    if (index !== -1) this.waiters.splice(index, 1)[0]!.resolve(line);
  }

  private send(command: string): void {
    if (this.exited) throw new Error('Engine process has exited');
    this.process.stdin.write(`${command}\n`);
  }

  private waitFor(match: (line: string) => boolean, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        match,
        resolve: (line) => {
          clearTimeout(timer);
          resolve(line);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index !== -1) this.waiters.splice(index, 1);
        reject(new Error(`Engine did not answer within ${timeoutMs} ms`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  private async ready(): Promise<void> {
    this.send('isready');
    await this.waitFor((line) => line === 'readyok', 10_000);
  }

  async analyse(fen: string, limits: SearchLimits): Promise<EngineResult> {
    const run = this.busy.then(() => this.search(fen, limits));
    this.busy = run.catch(() => undefined);
    return run;
  }

  private async search(fen: string, limits: SearchLimits): Promise<EngineResult> {
    this.lastInfo = null;
    this.send(`position fen ${fen}`);
    const go = ['go'];
    if (limits.nodes) go.push('nodes', String(limits.nodes));
    if (limits.depth) go.push('depth', String(limits.depth));
    if (limits.movetimeMs) go.push('movetime', String(limits.movetimeMs));
    if (go.length === 1) go.push('depth', '12');
    this.send(go.join(' '));
    const bestLine = await this.waitFor((line) => line.startsWith('bestmove'), this.options.searchTimeoutMs ?? 60_000);
    const best = bestLine.split(/\s+/)[1];
    const info: InfoLine = this.lastInfo ?? {};
    const whiteToMove = fen.split(' ')[1] !== 'b';
    const sign = whiteToMove ? 1 : -1;
    let evaluation: Evaluation;
    if (info.mate !== undefined) {
      // "mate 0" means the side to move is already checkmated.
      evaluation = info.mate === 0 ? { cp: sign * -CHECKMATED_CP, mate: null } : { cp: null, mate: sign * info.mate };
    } else {
      evaluation = { cp: sign * (info.cp ?? 0), mate: null };
    }
    return {
      evaluation,
      bestUci: best && best !== '(none)' ? best : null,
      pv: info.pv ?? [],
      depth: info.depth ?? 0,
      nodes: info.nodes ?? 0,
    };
  }

  async newGame(): Promise<void> {
    this.send('ucinewgame');
    await this.ready();
  }

  async quit(): Promise<void> {
    if (this.exited) return;
    const exited = new Promise<void>((resolve) => this.process.once('exit', () => resolve()));
    try {
      this.send('quit');
    } catch {
      return;
    }
    const timer = setTimeout(() => this.process.kill('SIGKILL'), 2000);
    await exited;
    clearTimeout(timer);
  }
}
