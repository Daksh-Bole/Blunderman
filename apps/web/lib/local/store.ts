import type { EvalCache, PositionEval } from '@blunderman/core/browser';
import type { GameDetail, GameSummary, Platform, Puzzle, ReportResponse } from '@/lib/api';

/**
 * Reports analysed in the browser live in the browser's IndexedDB: the report and its
 * game list under the player, every game's moves under the game's id, and engine
 * results under the position, so analysing again only searches new positions. When
 * IndexedDB is missing (some private windows), everything is kept in memory instead.
 */
export interface LocalReport {
  response: ReportResponse;
  games: GameSummary[];
  puzzles: Puzzle[];
}

const DB_NAME = 'blunderman';
const DB_VERSION = 1;
const REPORTS = 'reports';
const GAMES = 'games';
const POSITIONS = 'positions';

const memory = { reports: new Map<string, LocalReport>(), games: new Map<string, GameDetail>(), positions: new Map<string, PositionEval>() };
let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (opening) return opening;
  opening = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of [REPORTS, GAMES, POSITIONS]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save to this browser'));
    tx.onabort = () => reject(tx.error ?? new Error('Could not save to this browser'));
  });

const result = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not read from this browser'));
  });

export const reportKey = (platform: Platform, username: string) => `${platform}/${username.toLowerCase()}`;

export async function loadLocalReport(platform: Platform, username: string): Promise<LocalReport | null> {
  const key = reportKey(platform, username);
  const db = await openDb();
  if (!db) return memory.reports.get(key) ?? null;
  const stored = await result(db.transaction(REPORTS).objectStore(REPORTS).get(key));
  return (stored as LocalReport | undefined) ?? null;
}

export async function loadLocalGame(id: string): Promise<GameDetail | null> {
  const db = await openDb();
  if (!db) return memory.games.get(id) ?? null;
  const stored = await result(db.transaction(GAMES).objectStore(GAMES).get(id));
  return (stored as GameDetail | undefined) ?? null;
}

export async function saveLocalReport(platform: Platform, username: string, report: LocalReport, details: GameDetail[]): Promise<void> {
  const key = reportKey(platform, username);
  const db = await openDb();
  if (!db) {
    memory.reports.set(key, report);
    for (const game of details) memory.games.set(String(game.id), game);
    return;
  }
  const tx = db.transaction([REPORTS, GAMES], 'readwrite');
  tx.objectStore(REPORTS).put(report, key);
  const games = tx.objectStore(GAMES);
  for (const game of details) games.put(game, String(game.id));
  await done(tx);
}

/** Engine results kept in the browser, keyed like the server's cache. */
export const browserEvalCache: EvalCache = {
  async getMany(keys) {
    const found = new Map<string, PositionEval>();
    const db = await openDb();
    if (!db) {
      for (const key of keys) {
        const value = memory.positions.get(key);
        if (value) found.set(key, value);
      }
      return found;
    }
    const store = db.transaction(POSITIONS).objectStore(POSITIONS);
    const values = await Promise.all(keys.map((key) => result(store.get(key)) as Promise<PositionEval | undefined>));
    values.forEach((value, index) => {
      if (value) found.set(keys[index]!, value);
    });
    return found;
  },
  async setMany(entries) {
    const db = await openDb();
    if (!db) {
      for (const [key, value] of entries) memory.positions.set(key, value);
      return;
    }
    const tx = db.transaction(POSITIONS, 'readwrite');
    const store = tx.objectStore(POSITIONS);
    for (const [key, value] of entries) store.put(value, key);
    await done(tx);
  },
};
