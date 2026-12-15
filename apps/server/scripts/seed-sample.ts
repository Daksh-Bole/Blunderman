/**
 * Loads the synthetic sample games into the database as the "demo/sample" player
 * and analyses them, so the dashboard has a report to show without importing anything.
 * Doubles as a benchmark: it prints how long the analysis took.
 *
 *   npm run sample:seed -w @blunderman/server
 */
import { readFileSync } from 'node:fs';
import { EnginePool, UciEngine, type ImportedGame } from '@blunderman/core';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrations.js';
import { PgEvalCache, Repository, createPool } from '../src/db/repository.js';
import { processJob } from '../src/jobs/processor.js';

const config = loadConfig();
const file = process.argv[2] ?? new URL('../sample/sample-games.json', import.meta.url).pathname;
const games = JSON.parse(readFileSync(file, 'utf8')) as ImportedGame[];

const pool = createPool(config.databaseUrl);
await migrate(pool);
const repo = new Repository(pool);
const player = await repo.upsertPlayer('demo', 'sample');
await pool.query(`update players set display_name = 'Sample player' where id = $1`, [player.id]);
const inserted = await repo.insertGames(player.id, 'sample', games);
console.log(`Inserted ${inserted} new games for demo/sample`);

const engines = await EnginePool.create(() => UciEngine.start({ path: config.stockfishPath, hashMb: 64 }), config.enginePoolSize);
const started = Date.now();
let lastLine = '';
const result = await processJob(
  { kind: 'analyse', playerId: player.id },
  { repo, engine: engines, cache: new PgEvalCache(pool), nodes: config.engineNodes },
  (progress) => {
    const line = `${progress.stage}: ${progress.analysed}/${progress.total} games`;
    if (line !== lastLine) {
      lastLine = line;
      process.stdout.write(`\r${line}   `);
    }
  },
);
const seconds = (Date.now() - started) / 1000;
console.log(
  `\nAnalysed ${result.analysed} games (${result.failed} failed) in ${seconds.toFixed(1)} s ` +
    `with ${engines.size} engines at ${config.engineNodes} nodes per position.`,
);
await engines.close();
await pool.end();
