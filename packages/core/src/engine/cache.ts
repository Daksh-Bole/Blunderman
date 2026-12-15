import type { PositionEval } from '../analysis.js';

/** Stores engine results by position key, so positions that repeat across games are searched once. */
export interface EvalCache {
  getMany(keys: string[]): Promise<Map<string, PositionEval>>;
  setMany(entries: Map<string, PositionEval>): Promise<void>;
}

/** In-memory cache that drops the least recently used positions past `maxEntries`. */
export class MemoryEvalCache implements EvalCache {
  private readonly entries = new Map<string, PositionEval>();

  constructor(private readonly maxEntries = 200_000) {}

  get size(): number {
    return this.entries.size;
  }

  async getMany(keys: string[]): Promise<Map<string, PositionEval>> {
    const found = new Map<string, PositionEval>();
    for (const key of keys) {
      const value = this.entries.get(key);
      if (!value) continue;
      this.entries.delete(key);
      this.entries.set(key, value);
      found.set(key, value);
    }
    return found;
  }

  async setMany(entries: Map<string, PositionEval>): Promise<void> {
    for (const [key, value] of entries) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
