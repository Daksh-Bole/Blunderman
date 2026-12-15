import os from 'node:os';

export interface Config {
  host: string;
  port: number;
  databaseUrl: string;
  redisUrl: string;
  stockfishPath: string;
  /** Engines the worker runs side by side; defaults to one per CPU core. */
  enginePoolSize: number;
  /** Node budget per position. More nodes, deeper and slower analysis. */
  engineNodes: number;
  maxGamesPerImport: number;
  visionUrl: string | null;
  corsOrigins: string[];
  logLevel: string;
}

const int = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    host: env.HOST ?? '0.0.0.0',
    port: int(env.PORT, 4000),
    databaseUrl: env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/blunderman',
    redisUrl: env.REDIS_URL ?? 'redis://localhost:6379',
    stockfishPath: env.STOCKFISH_PATH ?? '/usr/games/stockfish',
    enginePoolSize: int(env.ENGINE_POOL_SIZE, Math.max(1, os.availableParallelism())),
    engineNodes: int(env.ENGINE_NODES, 40_000),
    maxGamesPerImport: int(env.MAX_GAMES_PER_IMPORT, 100),
    visionUrl: env.VISION_URL?.replace(/\/$/, '') || null,
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((o) => o.trim()).filter(Boolean),
    logLevel: env.LOG_LEVEL ?? 'info',
  };
}
