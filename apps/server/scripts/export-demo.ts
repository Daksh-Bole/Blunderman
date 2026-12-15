/**
 * Writes the sample player's report, puzzles and games as static JSON for the web
 * app's demo mode, so the hosted demo works without the API, worker or database.
 *
 *   npm run sample:export -w @blunderman/server
 *
 * Game ids become "demo-<n>", where n comes from the sample game's source id, so links
 * stay the same however the database numbered the games.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Moment, Puzzle, WeaknessReport } from '@blunderman/core';
import { loadConfig } from '../src/config.js';
import { Repository, createPool } from '../src/db/repository.js';

const OUT = process.argv[2] ?? new URL('../../web/public/demo', import.meta.url).pathname;

const pool = createPool(loadConfig().databaseUrl);
const repo = new Repository(pool);
const player = await repo.findPlayer('demo', 'sample');
if (!player) throw new Error('No demo player: run npm run sample:seed first');
const stored = await repo.getReport(player.id);
if (!stored) throw new Error('The demo player has no report yet');

const { rows } = await pool.query<{ id: string; source_id: string }>('select id, source_id from games where player_id = $1', [player.id]);
const demoId = new Map(rows.map((row) => [String(row.id), `demo-${row.source_id.split('-').at(-1)}`]));
const toDemo = (id: string | number) => {
  const mapped = demoId.get(String(id));
  if (!mapped) throw new Error(`Game ${id} is not a sample game`);
  return mapped;
};
const fixMoment = (moment: Moment): Moment => ({ ...moment, gameId: toDemo(moment.gameId), url: null });

const report: WeaknessReport = structuredClone(stored.report);
report.openings = report.openings.map((o) => ({ ...o, gameIds: o.gameIds.map(toDemo) }));
report.timeTrouble.examples = report.timeTrouble.examples.map(fixMoment);
report.phases.examples = report.phases.examples.map(fixMoment);
report.conversion.examples = report.conversion.examples.map(fixMoment);
report.missedChances.examples = report.missedChances.examples.map(fixMoment);

const puzzles: Puzzle[] = stored.puzzles.map((p) => ({ ...p, id: `${toDemo(p.gameId)}:${p.ply}`, gameId: toDemo(p.gameId), url: null }));
const counts = await repo.countGames(player.id);
const games = (await repo.listGames(player.id, 200, 0)).map((g) => ({ ...g, id: toDemo(g.id), url: null }));
const publicPlayer = { ...player, id: 0, createdAt: stored.generatedAt, lastImportAt: null };

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'games'), { recursive: true });
const write = (file: string, data: unknown) => writeFileSync(join(OUT, file), JSON.stringify(data));
write('report.json', { player: publicPlayer, report, generatedAt: stored.generatedAt, counts });
write('puzzles.json', { puzzles });
write('games.json', { games, total: games.length });
for (const summary of games) {
  const numericId = [...demoId.entries()].find(([, value]) => value === summary.id)![0];
  const detail = await repo.getGame(Number(numericId));
  write(`games/${summary.id.replace('demo-', '')}.json`, { ...detail, id: summary.id, url: null });
}
console.log(`Exported the sample report, ${puzzles.length} puzzles and ${games.length} games to ${OUT}`);
await pool.end();
