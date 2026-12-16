import { existsSync, readFileSync } from 'node:fs';
import { Queue, Worker } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EnginePool, UciEngine, type ImportOptions, type ImportedGame } from '@blunderman/core';
import { buildApp } from '../src/api/app.js';
import { migrate } from '../src/db/migrations.js';
import { PgEvalCache, Repository, createPool } from '../src/db/repository.js';
import { processJob, type GameImporter } from '../src/jobs/processor.js';
import { QUEUE_NAME, createQueueEvents, redisConnection, type JobData, type JobResult } from '../src/jobs/queue.js';

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const REDIS_URL = process.env.TEST_REDIS_URL;
const STOCKFISH = process.env.STOCKFISH_PATH ?? '/usr/games/stockfish';
const enabled = Boolean(DATABASE_URL && REDIS_URL && existsSync(STOCKFISH));

const fixtureGames = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as ImportedGame[];

const OPERA_AS_SAMPLE = `[White "sample"]\n[Black "Duke Karl"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

describe.skipIf(!enabled)('API and worker against Postgres, Redis and Stockfish', () => {
  let pool: pg.Pool;
  let queue: Queue<JobData, JobResult>;
  let queueEvents: ReturnType<typeof createQueueEvents>;
  let worker: Worker<JobData, JobResult>;
  let engines: EnginePool;
  let app: FastifyInstance;
  const importerCalls: ImportOptions[] = [];

  // Stands in for Lichess: the fixture games, filtered by `since` like the real export.
  const fakeLichess: GameImporter = async function* (_username, options) {
    importerCalls.push(options);
    for (const game of fixtureGames) {
      if (options.since !== undefined && Date.parse(game.playedAt!) < options.since) continue;
      yield { ...game, source: 'lichess', url: `https://lichess.org/${game.sourceId}` };
    }
  };

  const waitFor = async (jobId: string) => {
    const job = await queue.getJob(jobId);
    return (await job!.waitUntilFinished(queueEvents, 180_000)) as JobResult;
  };

  beforeAll(async () => {
    pool = createPool(DATABASE_URL!);
    await pool.query('drop schema if exists public cascade; create schema public;');
    await migrate(pool);
    const repo = new Repository(pool);
    queue = new Queue<JobData, JobResult>(QUEUE_NAME, { connection: redisConnection(REDIS_URL!) });
    await queue.obliterate({ force: true });
    queueEvents = createQueueEvents(REDIS_URL!);
    await queueEvents.waitUntilReady();
    engines = await EnginePool.create(() => UciEngine.start({ path: STOCKFISH }), 2);
    worker = new Worker<JobData, JobResult>(
      QUEUE_NAME,
      (job) =>
        processJob(
          job.data,
          { repo, engine: engines, cache: new PgEvalCache(pool), nodes: 3000, importers: { lichess: fakeLichess, chesscom: fakeLichess } },
          (progress) => job.updateProgress(progress as unknown as object),
        ),
      { connection: redisConnection(REDIS_URL!) },
    );
    app = await buildApp({
      repo,
      queue,
      queueEvents,
      positionEngine: async () => engines,
      visionUrl: null,
      maxGamesPerImport: 100,
      corsOrigins: ['http://localhost:3000'],
    });
  });

  afterAll(async () => {
    await app?.close();
    await worker?.close();
    await queueEvents?.close();
    await queue?.close();
    await engines?.close();
    await pool?.end();
  });

  it('reports health', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.json()).toEqual({ ok: true, db: true, redis: true });
  });

  it('rejects bad import requests', async () => {
    const short = await app.inject({ method: 'POST', url: '/api/imports', payload: { platform: 'lichess', username: 'x' } });
    expect(short.statusCode).toBe(400);
    const platform = await app.inject({ method: 'POST', url: '/api/imports', payload: { platform: 'fics', username: 'sample' } });
    expect(platform.statusCode).toBe(400);
    const missing = await app.inject({ method: 'GET', url: '/api/players/lichess/nobody_here/report' });
    expect(missing.statusCode).toBe(404);
  });

  it('imports, analyses and builds a report', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/imports', payload: { platform: 'lichess', username: 'Sample' } });
    expect(response.statusCode).toBe(202);
    const { jobId, player } = response.json();
    expect(player).toMatchObject({ platform: 'lichess', username: 'sample', displayName: 'Sample' });

    const result = await waitFor(jobId);
    expect(result).toMatchObject({ imported: 12, analysed: 12, failed: 0, games: 12 });

    const job = (await app.inject({ method: 'GET', url: `/api/jobs/${jobId}` })).json();
    expect(job).toMatchObject({ state: 'completed', progress: { stage: 'done' } });

    const events = await app.inject({ method: 'GET', url: `/api/jobs/${jobId}/events` });
    expect(events.headers['content-type']).toContain('text/event-stream');
    expect(events.body).toContain('event: completed');

    const { report, counts } = (await app.inject({ method: 'GET', url: '/api/players/lichess/sample/report' })).json();
    expect(counts).toMatchObject({ total: 12, analysed: 12, pending: 0 });
    expect(report.overall.games).toBe(12);
    expect(report.sample.moves).toBeGreaterThan(200);
    expect(report.timeTrouble.movesWithClock).toBe(report.sample.moves);
    expect(report.openings.length).toBeGreaterThan(1);

    const games = (await app.inject({ method: 'GET', url: '/api/players/lichess/sample/games?limit=5' })).json();
    expect(games.total).toBe(12);
    expect(games.games).toHaveLength(5);
    expect(typeof games.games[0].accuracy).toBe('number');

    const detail = (await app.inject({ method: 'GET', url: `/api/games/${games.games[0].id}` })).json();
    expect(detail.moves.length).toBeGreaterThan(10);
    expect(detail.moves[0]).toHaveProperty('bestSan');
    expect(detail.moves[0].winBefore).toBeGreaterThan(0);

    const { puzzles } = (await app.inject({ method: 'GET', url: '/api/players/lichess/sample/puzzles' })).json();
    expect(Array.isArray(puzzles)).toBe(true);
  });

  it('only asks for newer games on the next import', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/imports', payload: { platform: 'lichess', username: 'sample' } });
    const result = await waitFor(response.json().jobId);
    expect(result.imported).toBe(0);
    expect(importerCalls.at(-1)!.since).toBeGreaterThan(0);
  });

  it('builds the report for a setting, and imports what a setting needs', async () => {
    // Twelve games came back when 100 were asked for, so the whole history is stored.
    const report = (await app.inject({ method: 'GET', url: '/api/players/lichess/sample/report?scope=last500' })).json();
    expect(report.scope).toEqual({ id: 'last500', covered: true, games: 12 });
    expect(report.report.overall.games).toBe(12);
    const games = (await app.inject({ method: 'GET', url: '/api/players/lichess/sample/games?scope=last100&limit=500' })).json();
    expect(games.total).toBe(12);
    const { puzzles } = (await app.inject({ method: 'GET', url: '/api/players/lichess/sample/puzzles?scope=last100' })).json();
    expect(Array.isArray(puzzles)).toBe(true);
    const bad = await app.inject({ method: 'GET', url: '/api/players/lichess/sample/report?scope=last1000' });
    expect(bad.statusCode).toBe(400);

    const response = await app.inject({ method: 'POST', url: '/api/imports', payload: { platform: 'lichess', username: 'sample', scope: 'last500' } });
    expect(response.statusCode).toBe(202);
    await waitFor(response.json().jobId);
    // A setting downloads its whole range, not only games newer than the last import.
    expect(importerCalls.at(-1)).toMatchObject({ max: 500 });
    expect(importerCalls.at(-1)!.since).toBeUndefined();
  });

  it('accepts a game entered from an over-the-board scoresheet', async () => {
    const bad = await app.inject({ method: 'POST', url: '/api/players/lichess/sample/games/pgn', payload: { pgn: '1. e4 e5 2. Ke3', color: 'w' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toContain('ply 3');

    const response = await app.inject({ method: 'POST', url: '/api/players/lichess/sample/games/pgn', payload: { pgn: OPERA_AS_SAMPLE, color: 'w' } });
    expect(response.statusCode).toBe(202);
    await waitFor(response.json().jobId);
    const { counts, report } = (await app.inject({ method: 'GET', url: '/api/players/lichess/sample/report' })).json();
    expect(counts.total).toBe(13);
    expect(report.overall.games).toBe(13);
  });

  it('analyses a single position', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/positions/analyse',
      payload: { fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', nodes: 20_000 },
    });
    expect(response.json()).toMatchObject({ bestSan: 'Rd8#', evaluation: { mate: 1 }, gameOver: false });
    const invalid = await app.inject({ method: 'POST', url: '/api/positions/analyse', payload: { fen: 'not a chess position at all' } });
    expect(invalid.statusCode).toBe(400);
  });

  it('says when scanning is not configured', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/scans/board',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      payload: '--x\r\nContent-Disposition: form-data; name="image"; filename="b.png"\r\n\r\nPNG\r\n--x--\r\n',
    });
    expect(response.statusCode).toBe(503);
  });
});
