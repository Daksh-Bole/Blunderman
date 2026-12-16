import type { EvalCache, HistoryCoverage, PositionEval } from '@blunderman/core/browser';
import type { GameDetail, Platform, Player } from '@/lib/api';

/**
 * Games analysed in the browser live in the browser's IndexedDB: per player, what is
 * known about their history and the ids of their stored games; every game's moves under
 * its id; and engine results under the position, so analysing again only searches new
 * positions. Reports are built from the stored games for whichever setting is chosen.
 * When IndexedDB is missing (some private windows), everything is kept in memory.
 */
export interface LocalPlayer {
  player: Player;
  coverage: HistoryCoverage;
  /** Stored games, newest first. */
  ids: string[];
  updatedAt: string;
}

const DB_NAME = 'blunderman';
// Version 2 replaced saved reports with saved games, reports being built per setting.
const DB_VERSION = 2;
const PLAYERS = 'players';
const GAMES = 'games';
const POSITIONS = 'positions';

const memory = { players: new Map<string, LocalPlayer>(), games: new Map<string, GameDetail>(), positions: new Map<string, PositionEval>() };
let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (opening) return opening;
  opening = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (event) => {
        const db = request.result;
        if (event.oldVersion < 2) {
          // Version 1 kept one finished report per player and games under index-based ids.
          if (db.objectStoreNames.contains('reports')) db.deleteObjectStore('reports');
          if (db.objectStoreNames.contains(GAMES)) db.deleteObjectStore(GAMES);
        }
        for (const name of [PLAYERS, GAMES, POSITIONS]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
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

export const playerKey = (platform: Platform, username: string) => `${platform}/${username.toLowerCase()}`;

export async function loadLocalPlayer(platform: Platform, username: string): Promise<LocalPlayer | null> {
  const key = playerKey(platform, username);
  const db = await openDb();
  if (!db) return memory.players.get(key) ?? null;
  const stored = await result(db.transaction(PLAYERS).objectStore(PLAYERS).get(key));
  return (stored as LocalPlayer | undefined) ?? null;
}

export async function loadLocalGame(id: string): Promise<GameDetail | null> {
  const db = await openDb();
  if (!db) return memory.games.get(id) ?? null;
  const stored = await result(db.transaction(GAMES).objectStore(GAMES).get(id));
  return (stored as GameDetail | undefined) ?? null;
}

/** Stored games by id, in the order asked for; any that are missing are left out. */
export async function loadLocalGames(ids: string[]): Promise<GameDetail[]> {
  const db = await openDb();
  if (!db) return ids.flatMap((id) => memory.games.get(id) ?? []);
  const store = db.transaction(GAMES).objectStore(GAMES);
  const games = await Promise.all(ids.map((id) => result(store.get(id)) as Promise<GameDetail | undefined>));
  return games.filter((game): game is GameDetail => game !== undefined);
}

export async function saveLocalPlayer(platform: Platform, username: string, record: LocalPlayer, newGames: GameDetail[]): Promise<void> {
  const key = playerKey(platform, username);
  const db = await openDb();
  if (!db) {
    memory.players.set(key, record);
    for (const game of newGames) memory.games.set(String(game.id), game);
    return;
  }
  const tx = db.transaction([PLAYERS, GAMES], 'readwrite');
  tx.objectStore(PLAYERS).put(record, key);
  const games = tx.objectStore(GAMES);
  for (const game of newGames) games.put(game, String(game.id));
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
