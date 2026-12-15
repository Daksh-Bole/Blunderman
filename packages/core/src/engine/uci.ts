import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { goCommand, parseInfoLine, searchResult, type Analyser, type EngineResult, type InfoLine, type SearchLimits } from './protocol.js';

export interface EngineOptions {
  /** Path to a UCI engine binary, e.g. /usr/games/stockfish. */
  path: string;
  args?: string[];
  threads?: number;
  hashMb?: number;
  /** Fail a single search that takes longer than this. */
  searchTimeoutMs?: number;
}

interface Waiter {
  match: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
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
    this.send(goCommand(limits));
    const bestLine = await this.waitFor((line) => line.startsWith('bestmove'), this.options.searchTimeoutMs ?? 60_000);
    return searchResult(fen, bestLine, this.lastInfo);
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
