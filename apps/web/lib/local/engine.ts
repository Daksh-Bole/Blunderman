import { EnginePool, goCommand, parseInfoLine, searchResult, type Analyser, type EngineResult, type InfoLine, type SearchLimits } from '@blunderman/core/browser';

/** Stockfish 19 compiled to WebAssembly, lite network, single-threaded (see public/stockfish/README.txt). */
const ENGINE_URL = '/stockfish/stockfish-19-lite-single.js';

interface Waiter {
  match: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
  timer: number;
}

/** Stockfish running in a Web Worker, one search at a time, speaking UCI over postMessage. */
export class WorkerEngine implements Analyser {
  private readonly waiters: Waiter[] = [];
  private lastInfo: InfoLine | null = null;
  private busy: Promise<unknown> = Promise.resolve();
  private failure: Error | null = null;

  private constructor(private readonly worker: Worker) {
    worker.onmessage = (event: MessageEvent) => this.onLine(String(event.data));
    worker.onerror = (event: ErrorEvent) => this.fail(new Error(event.message || 'The chess engine could not start in this browser'));
  }

  static async start(hashMb = 16): Promise<WorkerEngine> {
    const engine = new WorkerEngine(new Worker(ENGINE_URL));
    try {
      engine.send('uci');
      // The first start downloads and compiles the engine, which can be slow on a phone.
      await engine.waitFor((line) => line === 'uciok', 60_000);
      engine.send(`setoption name Hash value ${hashMb}`);
      engine.send('isready');
      await engine.waitFor((line) => line === 'readyok', 30_000);
      return engine;
    } catch (error) {
      await engine.quit();
      throw error;
    }
  }

  private onLine(line: string): void {
    const info = parseInfoLine(line);
    if (info) this.lastInfo = info;
    const index = this.waiters.findIndex((waiter) => waiter.match(line));
    if (index === -1) return;
    const [waiter] = this.waiters.splice(index, 1);
    window.clearTimeout(waiter!.timer);
    waiter!.resolve(line);
  }

  private fail(error: Error): void {
    this.failure = error;
    for (const waiter of this.waiters.splice(0)) {
      window.clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }

  private send(command: string): void {
    if (this.failure) throw this.failure;
    this.worker.postMessage(command);
  }

  private waitFor(match: (line: string) => boolean, timeoutMs: number): Promise<string> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        match,
        resolve,
        reject,
        timer: window.setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index !== -1) this.waiters.splice(index, 1);
          reject(new Error('The chess engine stopped answering'));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  analyse(fen: string, limits: SearchLimits): Promise<EngineResult> {
    const run = this.busy.then(() => this.search(fen, limits));
    this.busy = run.catch(() => undefined);
    return run;
  }

  private async search(fen: string, limits: SearchLimits): Promise<EngineResult> {
    this.lastInfo = null;
    this.send(`position fen ${fen}`);
    this.send(goCommand(limits));
    const bestLine = await this.waitFor((line) => line.startsWith('bestmove'), 60_000);
    return searchResult(fen, bestLine, this.lastInfo);
  }

  async quit(): Promise<void> {
    this.fail(new Error('The chess engine was stopped'));
    this.worker.terminate();
  }
}

/** How many engines to run at once: one per core, leaving one for the page itself. */
export function engineCount(): number {
  const cores = typeof navigator === 'undefined' ? 2 : navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(cores - 1, 8));
}

export function startEnginePool(size = engineCount()): Promise<EnginePool> {
  return EnginePool.create(() => WorkerEngine.start(), size);
}
