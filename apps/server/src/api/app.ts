import { createHash } from 'node:crypto';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { Queue, QueueEvents } from 'bullmq';
import { Chess } from 'chess.js';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  PgnError,
  REPORT_SCOPES,
  buildReport,
  coversScope,
  extractPuzzles,
  gamesInScope,
  parseGame,
  terminalEval,
  winPercentWhite,
  type GameResult,
  type ImportedGame,
  type PositionAnalyser,
  type ReportScope,
} from '@blunderman/core';
import type { PlatformId, Repository } from '../db/repository.js';
import type { JobData, JobResult } from '../jobs/queue.js';

export interface AppDeps {
  repo: Repository;
  queue: Queue<JobData, JobResult>;
  queueEvents: QueueEvents | null;
  /** Lazily starts the engine used for single-position analysis. */
  positionEngine: (() => Promise<PositionAnalyser>) | null;
  visionUrl: string | null;
  maxGamesPerImport: number;
  corsOrigins: string[];
  logger?: boolean | { level: string };
  importRateLimit?: number;
}

const USERNAME = '^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$';
const PLATFORMS = ['lichess', 'chesscom'];
const READ_PLATFORMS = ['lichess', 'chesscom', 'demo'];
const SCOPES = Object.keys(REPORT_SCOPES);
const scopeQuerySchema = { type: 'object', properties: { scope: { type: 'string', enum: SCOPES } } };

interface PlayerParams {
  platform: PlatformId;
  username: string;
}

const playerParamsSchema = {
  type: 'object',
  required: ['platform', 'username'],
  properties: {
    platform: { type: 'string', enum: READ_PLATFORMS },
    username: { type: 'string', pattern: USERNAME },
  },
} as const;

/** Builds the Fastify app with its dependencies passed in, so tests can run it without a network. */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 12 * 1024 * 1024 });
  const { repo, queue } = deps;

  await app.register(cors, { origin: deps.corsOrigins });
  await app.register(rateLimit, { global: false });

  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    void reply.status(status).send({ error: status >= 500 ? 'Something went wrong on our side' : error.message });
  });

  const findPlayerOr404 = async (params: PlayerParams, reply: FastifyReply) => {
    const player = await repo.findPlayer(params.platform, params.username);
    if (!player) {
      void reply.status(404).send({ error: `No games imported yet for ${params.username}` });
      return null;
    }
    return player;
  };

  app.get('/health', async () => {
    const db = await repo.pool
      .query('select 1')
      .then(() => true)
      .catch(() => false);
    const redis = await queue
      .getJobCounts('waiting')
      .then(() => true)
      .catch(() => false);
    return { ok: db && redis, db, redis };
  });

  app.post<{ Body: { platform: 'lichess' | 'chesscom'; username: string; max?: number; scope?: ReportScope } }>(
    '/api/imports',
    {
      config: { rateLimit: { max: deps.importRateLimit ?? 10, timeWindow: '1 minute' } },
      schema: {
        body: {
          type: 'object',
          required: ['platform', 'username'],
          additionalProperties: false,
          properties: {
            platform: { type: 'string', enum: PLATFORMS },
            username: { type: 'string', pattern: USERNAME },
            max: { type: 'integer', minimum: 1, maximum: deps.maxGamesPerImport },
            scope: { type: 'string', enum: SCOPES },
          },
        },
      },
    },
    async (request, reply) => {
      const { platform, username, scope } = request.body;
      // A report setting brings its own limit: up to 500 games.
      const max = scope ? REPORT_SCOPES[scope].max : (request.body.max ?? deps.maxGamesPerImport);
      const player = await repo.upsertPlayer(platform, username);
      const jobId = `import-${platform}-${player.username}`;
      const existing = await queue.getJob(jobId);
      if (existing) {
        const state = await existing.getState();
        if (['waiting', 'active', 'delayed', 'prioritized', 'waiting-children'].includes(state)) {
          return reply.status(202).send({ jobId, player, alreadyRunning: true });
        }
        await existing.remove();
      }
      await queue.add('import', { kind: 'import', playerId: player.id, platform, username: player.username, max, ...(scope ? { scope } : {}) }, { jobId });
      return reply.status(202).send({ jobId, player, alreadyRunning: false });
    },
  );

  app.get<{ Params: { id: string } }>('/api/jobs/:id', async (request, reply) => {
    const job = await queue.getJob(request.params.id);
    if (!job) return reply.status(404).send({ error: 'Job not found' });
    const state = await job.getState();
    return {
      id: job.id,
      state,
      progress: job.progress,
      result: job.returnvalue ?? null,
      error: job.failedReason ?? null,
      playerId: job.data.playerId,
    };
  });

  app.get<{ Params: { id: string } }>('/api/jobs/:id/events', async (request, reply) => streamJob(request, reply));

  async function streamJob(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const id = request.params.id;
    const job = await queue.getJob(id);
    if (!job) return reply.status(404).send({ error: 'Job not found' });

    reply.hijack();
    const res = reply.raw;
    const origin = request.headers.origin;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...(origin && deps.corsOrigins.includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

    let closed = false;
    const timers: NodeJS.Timeout[] = [];
    const events = deps.queueEvents;
    const parse = (value: unknown) => {
      if (typeof value !== 'string') return value;
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    };
    const onProgress = ({ jobId, data }: { jobId: string; data: unknown }) => {
      if (jobId === id) send('progress', data);
    };
    const onCompleted = ({ jobId, returnvalue }: { jobId: string; returnvalue: unknown }) => {
      if (jobId !== id) return;
      send('completed', { result: parse(returnvalue) });
      finish();
    };
    const onFailed = ({ jobId, failedReason }: { jobId: string; failedReason: string }) => {
      if (jobId !== id) return;
      send('failed', { error: failedReason });
      finish();
    };
    function finish() {
      if (closed) return;
      closed = true;
      timers.forEach(clearInterval);
      events?.off('progress', onProgress);
      events?.off('completed', onCompleted);
      events?.off('failed', onFailed);
      res.end();
    }

    const sendState = async () => {
      const current = await queue.getJob(id);
      if (!current) return finish();
      const state = await current.getState();
      if (state === 'completed') {
        send('completed', { result: current.returnvalue });
        finish();
      } else if (state === 'failed') {
        send('failed', { error: current.failedReason });
        finish();
      } else {
        send('state', { state, progress: current.progress });
      }
    };

    request.raw.on('close', finish);
    events?.on('progress', onProgress);
    events?.on('completed', onCompleted);
    events?.on('failed', onFailed);
    await sendState();
    if (!closed) {
      timers.push(setInterval(() => res.write(': ping\n\n'), 15_000));
      // A slow poll covers events that arrive while the listeners attach.
      timers.push(setInterval(() => void sendState().catch(() => finish()), events ? 5_000 : 1_000));
    }
  }

  app.get<{ Params: PlayerParams }>('/api/players/:platform/:username', { schema: { params: playerParamsSchema } }, async (request, reply) => {
    const player = await findPlayerOr404(request.params, reply);
    if (!player) return;
    const [counts, stored] = await Promise.all([repo.countGames(player.id), repo.getReport(player.id)]);
    return { player, counts, reportGeneratedAt: stored?.generatedAt ?? null };
  });

  /** The analysed games a report setting covers, newest first. */
  const scopedGames = async (playerId: number, scope: ReportScope) => gamesInScope(await repo.loadAnalyzedGames(playerId, 2000), scope);

  app.get<{ Params: PlayerParams; Querystring: { scope?: ReportScope } }>(
    '/api/players/:platform/:username/report',
    { schema: { params: playerParamsSchema, querystring: scopeQuerySchema } },
    async (request, reply) => {
      const player = await findPlayerOr404(request.params, reply);
      if (!player) return;
      const { scope } = request.query;
      if (!scope) {
        // Without a setting: the report saved by the last job, over every analysed game.
        const stored = await repo.getReport(player.id);
        if (!stored) return reply.status(404).send({ error: 'The report is not ready yet' });
        return { player, report: stored.report, generatedAt: stored.generatedAt, counts: await repo.countGames(player.id) };
      }
      const [games, coverage, times, counts] = await Promise.all([
        scopedGames(player.id, scope),
        repo.getCoverage(player.id),
        repo.gameTimes(player.id),
        repo.countGames(player.id),
      ]);
      const scopeInfo = { id: scope, covered: coversScope(coverage, times, scope), games: games.length };
      if (games.length === 0) return reply.status(404).send({ error: `No analysed games for "${REPORT_SCOPES[scope].label}" yet`, scope: scopeInfo });
      return { player, report: buildReport(games), generatedAt: new Date().toISOString(), counts, scope: scopeInfo };
    },
  );

  app.get<{ Params: PlayerParams; Querystring: { scope?: ReportScope } }>(
    '/api/players/:platform/:username/puzzles',
    { schema: { params: playerParamsSchema, querystring: scopeQuerySchema } },
    async (request, reply) => {
      const player = await findPlayerOr404(request.params, reply);
      if (!player) return;
      const { scope } = request.query;
      if (scope) return { puzzles: extractPuzzles(await scopedGames(player.id, scope)) };
      const stored = await repo.getReport(player.id);
      return { puzzles: stored?.puzzles ?? [] };
    },
  );

  app.get<{ Params: PlayerParams; Querystring: { limit?: number; offset?: number; scope?: ReportScope } }>(
    '/api/players/:platform/:username/games',
    {
      schema: {
        params: playerParamsSchema,
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 500, default: 50 },
            offset: { type: 'integer', minimum: 0, default: 0 },
            scope: { type: 'string', enum: SCOPES },
          },
        },
      },
    },
    async (request, reply) => {
      const player = await findPlayerOr404(request.params, reply);
      if (!player) return;
      const { limit = 50, offset = 0, scope } = request.query;
      if (scope) {
        const games = gamesInScope(await repo.listGames(player.id, 2000, 0), scope);
        return { games: games.slice(offset, offset + limit), total: games.length };
      }
      const [games, counts] = await Promise.all([repo.listGames(player.id, limit, offset), repo.countGames(player.id)]);
      return { games, total: counts.total };
    },
  );

  app.get<{ Params: { id: number } }>(
    '/api/games/:id',
    { schema: { params: { type: 'object', properties: { id: { type: 'integer', minimum: 1 } } } } },
    async (request, reply) => {
      const game = await repo.getGame(request.params.id);
      if (!game) return reply.status(404).send({ error: 'Game not found' });
      return game;
    },
  );

  app.post<{ Body: { fen: string; nodes?: number } }>(
    '/api/positions/analyse',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        body: {
          type: 'object',
          required: ['fen'],
          additionalProperties: false,
          properties: {
            fen: { type: 'string', minLength: 10, maxLength: 120 },
            nodes: { type: 'integer', minimum: 1000, maximum: 2_000_000 },
          },
        },
      },
    },
    async (request, reply) => {
      let chess: Chess;
      try {
        chess = new Chess(request.body.fen);
      } catch (error) {
        return reply.status(400).send({ error: `Invalid position: ${(error as Error).message}` });
      }
      const fen = chess.fen();
      const terminal = terminalEval(fen);
      if (terminal) {
        return { fen, evaluation: terminal.evaluation, bestUci: null, bestSan: null, pv: [], winWhite: winPercentWhite(terminal.evaluation), depth: 0, gameOver: true };
      }
      if (!deps.positionEngine) return reply.status(503).send({ error: 'Engine analysis is not available' });
      const engine = await deps.positionEngine();
      const result = await engine.analyse(fen, { nodes: request.body.nodes ?? 300_000 });
      const pv: string[] = [];
      const line = new Chess(fen);
      for (const uci of result.pv?.length ? result.pv : result.bestUci ? [result.bestUci] : []) {
        try {
          pv.push(line.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san);
        } catch {
          break;
        }
      }
      return {
        fen,
        evaluation: result.evaluation,
        bestUci: result.bestUci,
        bestSan: pv[0] ?? null,
        pv: pv.slice(0, 12),
        winWhite: winPercentWhite(result.evaluation),
        depth: result.depth,
        gameOver: false,
      };
    },
  );

  app.post<{ Params: PlayerParams; Body: { pgn: string; color: 'w' | 'b'; result?: GameResult; playedAt?: string } }>(
    '/api/players/:platform/:username/games/pgn',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        params: { ...playerParamsSchema, properties: { ...playerParamsSchema.properties, platform: { type: 'string', enum: PLATFORMS } } },
        body: {
          type: 'object',
          required: ['pgn', 'color'],
          additionalProperties: false,
          properties: {
            pgn: { type: 'string', minLength: 2, maxLength: 100_000 },
            color: { type: 'string', enum: ['w', 'b'] },
            result: { type: 'string', enum: ['1-0', '0-1', '1/2-1/2'] },
            playedAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
    async (request, reply) => {
      const { platform, username } = request.params;
      const { pgn, color } = request.body;
      let parsed;
      try {
        parsed = parseGame(pgn);
      } catch (error) {
        const message = error instanceof PgnError ? error.message : 'Could not read that PGN';
        return reply.status(400).send({ error: message });
      }
      const result = request.body.result ?? parsed.result;
      if (result === '*') return reply.status(400).send({ error: 'Tell us the result of the game (1-0, 0-1 or 1/2-1/2)' });
      if (parsed.moves.length < 2) return reply.status(400).send({ error: 'The game needs at least two moves' });

      const player = await repo.upsertPlayer(platform, username);
      const opponent = (color === 'w' ? parsed.headers.Black : parsed.headers.White) || 'Opponent (over the board)';
      const game: ImportedGame = {
        source: 'scan',
        sourceId: createHash('sha256').update(pgn).digest('hex').slice(0, 24),
        url: null,
        playedAt: request.body.playedAt ?? new Date().toISOString(),
        rated: false,
        speed: 'classical',
        timeControl: parsed.timeControl,
        white: { name: color === 'w' ? player.username : opponent, rating: null },
        black: { name: color === 'b' ? player.username : opponent, rating: null },
        result,
        eco: parsed.headers.ECO ?? null,
        openingName: parsed.headers.Opening ?? null,
        pgn,
      };
      const inserted = await repo.insertGames(player.id, player.username, [game]);
      const job = await queue.add('analyse', { kind: 'analyse', playerId: player.id });
      return reply.status(202).send({ jobId: job.id, inserted: inserted > 0, player });
    },
  );

  // Scans are forwarded untouched to the Python vision service.
  await app.register(async (scoped) => {
    scoped.addContentTypeParser('multipart/form-data', { parseAs: 'buffer', bodyLimit: 12 * 1024 * 1024 }, (_req, body, done) =>
      done(null, body),
    );
    const forward = async (path: string, request: FastifyRequest, reply: FastifyReply) => {
      if (!deps.visionUrl) return reply.status(503).send({ error: 'Scanning is not configured on this server' });
      const contentType = request.headers['content-type'] ?? 'application/octet-stream';
      const body = Buffer.isBuffer(request.body) ? request.body : JSON.stringify(request.body);
      let response: Response;
      try {
        response = await fetch(`${deps.visionUrl}${path}`, { method: 'POST', headers: { 'content-type': contentType }, body });
      } catch {
        return reply.status(502).send({ error: 'The scanning service is not responding' });
      }
      const text = await response.text();
      return reply.status(response.status).type(response.headers.get('content-type') ?? 'application/json').send(text);
    };
    scoped.post('/api/scans/board', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, (request, reply) =>
      forward('/board', request, reply),
    );
    scoped.post('/api/scans/scoresheet', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, (request, reply) =>
      forward('/scoresheet', request, reply),
    );
    scoped.post('/api/scans/scoresheet/decode', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, (request, reply) =>
      forward('/scoresheet/decode', request, reply),
    );
  });

  return app;
}
