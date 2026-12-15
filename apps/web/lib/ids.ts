/**
 * Game ids in page URLs: numbers for games in the server's database, demo-<n> for the
 * static sample games, and l-<platform>-<index>-<username> for games analysed in this
 * browser by the online demo.
 */
export const DEMO_GAME_ID = /^demo-(\d{1,4})$/;
export const LOCAL_GAME_ID = /^l-(lichess|chesscom)-(\d{1,4})-([a-z0-9_-]{2,30})$/;
export const DATABASE_GAME_ID = /^[1-9]\d{0,15}$/;

export const localGameId = (platform: 'lichess' | 'chesscom', username: string, index: number) =>
  `l-${platform}-${index}-${username.toLowerCase()}`;

export const isGameId = (id: string) => DEMO_GAME_ID.test(id) || LOCAL_GAME_ID.test(id) || DATABASE_GAME_ID.test(id);
