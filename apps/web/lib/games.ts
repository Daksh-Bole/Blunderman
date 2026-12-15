import { ApiError, api, type GameDetail } from './api';
import { DEMO_MODE } from './demo';
import { DATABASE_GAME_ID, DEMO_GAME_ID, LOCAL_GAME_ID } from './ids';
import { loadLocalGame } from './local/store';

export class GameNotFoundError extends Error {}

/** A game's moves and analysis: a static file for sample games, this browser's storage for games analysed here, the API for the rest. */
export async function loadGame(id: string): Promise<GameDetail> {
  const demo = DEMO_GAME_ID.exec(id);
  if (demo) return fetchGame(`/demo/games/${demo[1]}.json`);
  if (LOCAL_GAME_ID.test(id)) {
    const game = await loadLocalGame(id);
    if (!game) throw new GameNotFoundError("This game was analysed in another browser, or this browser's storage has been cleared.");
    return game;
  }
  if (DATABASE_GAME_ID.test(id) && !DEMO_MODE) return fetchGame(`/api/games/${id}`);
  throw new GameNotFoundError('There is no game with this id.');
}

async function fetchGame(path: string): Promise<GameDetail> {
  try {
    return await api<GameDetail>(path);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new GameNotFoundError('There is no game with this id.');
    throw error;
  }
}
