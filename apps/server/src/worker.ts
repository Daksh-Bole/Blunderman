import { Worker } from 'bullmq';
import { EnginePool, UciEngine } from '@blunderman/core';
import { loadConfig } from './config.js';
import { migrate } from './db/migrations.js';
import { PgEvalCache, Repository, createPool } from './db/repository.js';
import { processJob } from './jobs/processor.js';
import { QUEUE_NAME, redisConnection, type JobData, type JobResult } from './jobs/queue.js';

const config = loadConfig();
const pool = createPool(config.databaseUrl);
await migrate(pool);

const engines = await EnginePool.create(
  () => UciEngine.start({ path: config.stockfishPath, threads: 1, hashMb: 64 }),
  config.enginePoolSize,
);
const repo = new Repository(pool);
const cache = new PgEvalCache(pool);

const log = (message: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), level: 'info', msg: message, ...data }));

const worker = new Worker<JobData, JobResult>(
  QUEUE_NAME,
  (job) =>
    processJob(job.data, { repo, engine: engines, cache, nodes: config.engineNodes, log }, (progress) =>
      job.updateProgress(progress as unknown as object),
    ),
  { connection: redisConnection(config.redisUrl), concurrency: 1 },
);

worker.on('completed', (job, result) => log('job completed', { jobId: job.id, ...result }));
worker.on('failed', (job, error) => log('job failed', { jobId: job?.id, error: error.message }));
log('worker ready', { engines: engines.size, nodes: config.engineNodes });

async function shutdown(signal: string) {
  log('shutting down', { signal });
  await worker.close();
  await engines.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
