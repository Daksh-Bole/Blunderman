/**
 * The hosted demo runs without the API, worker and databases. The sample report, its
 * games and puzzles always come from static files in public/demo (written by
 * `npm run sample:export -w @blunderman/server`), and the scoresheet checker runs in
 * the browser. Importing games and reading pictures need the backend, so in demo mode
 * those show a note instead. next.config.ts decides the mode at build time.
 */
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === '1';

export const REPO_URL = 'https://github.com/Daksh-Bole/Blunderman';
export const RUN_LOCALLY_URL = `${REPO_URL}#running-it-locally`;

export const SAMPLE_REPORT_PATH = '/report/demo/sample';

const DEMO_GAME = /^demo-(\d{1,4})$/;

/** Where a game's data lives: a static file for sample games, the API for the rest. */
export function gameDataPath(id: string): string | null {
  const demo = DEMO_GAME.exec(id);
  if (demo) return `/demo/games/${demo[1]}.json`;
  if (/^\d+$/.test(id) && Number(id) > 0) return DEMO_MODE ? null : `/api/games/${id}`;
  return null;
}

export const isGameId = (id: string) => DEMO_GAME.test(id) || (/^\d+$/.test(id) && Number(id) > 0);
