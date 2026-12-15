import type { Analyser, EngineResult, SearchLimits } from './protocol.js';

/**
 * A fixed set of engines shared by many searches. Each engine runs one search
 * at a time; extra searches wait in line for the next free engine.
 */
export class EnginePool {
  private readonly idle: Analyser[] = [];
  private readonly waiting: { resolve: (engine: Analyser) => void; reject: (error: Error) => void }[] = [];
  private closed = false;

  private constructor(private readonly engines: Analyser[]) {
    this.idle.push(...engines);
  }

  static async create(factory: () => Promise<Analyser>, size: number): Promise<EnginePool> {
    const engines = await Promise.all(Array.from({ length: Math.max(1, size) }, () => factory()));
    return new EnginePool(engines);
  }

  get size(): number {
    return this.engines.length;
  }

  private acquire(): Promise<Analyser> {
    if (this.closed) return Promise.reject(new Error('Engine pool is closed'));
    const engine = this.idle.pop();
    if (engine) return Promise.resolve(engine);
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }));
  }

  private release(engine: Analyser): void {
    const next = this.waiting.shift();
    if (next) next.resolve(engine);
    else this.idle.push(engine);
  }

  async analyse(fen: string, limits: SearchLimits): Promise<EngineResult> {
    const engine = await this.acquire();
    try {
      return await engine.analyse(fen, limits);
    } finally {
      this.release(engine);
    }
  }

  /** Stops every engine. Searches still waiting for an engine fail instead of waiting forever. */
  async close(): Promise<void> {
    this.closed = true;
    for (const waiter of this.waiting.splice(0)) waiter.reject(new Error('Engine pool is closed'));
    await Promise.all(this.engines.map((engine) => engine.quit()));
  }
}
