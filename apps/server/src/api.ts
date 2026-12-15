import { EnginePool, UciEngine } from '@blunderman/core';
import { buildApp } from './api/app.js';
import { loadConfig } from './config.js';
import { migrate } from './db/migrations.js';
import { Repository, createPool } from './db/repository.js';
import { createQueue, createQueueEvents } from './jobs/queue.js';

const config = loadConfig();
const pool = createPool(config.databaseUrl);
await migrate(pool);

const queue = createQueue(config.redisUrl);
const queueEvents = createQueueEvents(config.redisUrl);

let engine: Promise<EnginePool> | null = null;
const positionEngine = () => (engine ??= EnginePool.create(() => UciEngine.start({ path: config.stockfishPath, hashMb: 64 }), 1));

const app = await buildApp({
  repo: new Repository(pool),
  queue,
  queueEvents,
  positionEngine,
  visionUrl: config.visionUrl,
  maxGamesPerImport: config.maxGamesPerImport,
  corsOrigins: config.corsOrigins,
  logger: { level: config.logLevel },
});

await app.listen({ host: config.host, port: config.port });

async function shutdown() {
  await app.close();
  await queueEvents.close();
  await queue.close();
  if (engine) await (await engine).close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
