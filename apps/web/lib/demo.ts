/**
 * The online demo runs without the API, worker and databases. The sample report, its
 * games and puzzles always come from static files in public/demo (written by
 * `npm run sample:export -w @blunderman/server`), and the scoresheet checker runs in
 * the browser. In demo mode, imported games are analysed in the browser too (see
 * lib/local), and reading pictures, which needs the vision service, shows a note.
 * next.config.ts decides the mode at build time.
 */
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === '1';

export const REPO_URL = 'https://github.com/Daksh-Bole/Blunderman';
export const RUN_LOCALLY_URL = `${REPO_URL}#running-it-locally`;

export const SAMPLE_REPORT_PATH = '/report/demo/sample';
