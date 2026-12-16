/**
 * Game ids in page URLs: numbers for games in the server's database, demo-<n> for the
 * static sample games, and l-<platform>-<username>-<game> for games analysed in this
 * browser by the online demo, <game> being the site's own game id.
 */
export const DEMO_GAME_ID = /^demo-(\d{1,4})$/;
export const LOCAL_GAME_ID = /^l-(lichess|chesscom)-([a-z0-9_-]{2,30})-([A-Za-z0-9]{4,40})$/;
export const DATABASE_GAME_ID = /^[1-9]\d{0,15}$/;

/** Stable across downloads, so a game keeps its page when newer games arrive. */
export const localGameId = (platform: 'lichess' | 'chesscom', username: string, sourceId: string) =>
  `l-${platform}-${username.toLowerCase()}-${sourceId.replace(/[^A-Za-z0-9]/g, '').slice(-40)}`;

export const isGameId = (id: string) => DEMO_GAME_ID.test(id) || LOCAL_GAME_ID.test(id) || DATABASE_GAME_ID.test(id);
