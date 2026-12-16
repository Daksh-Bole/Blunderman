import { Queue, QueueEvents } from 'bullmq';
import type { Platform, ReportScope } from '@blunderman/core';

export const QUEUE_NAME = 'analysis';

export type JobData =
  | {
      kind: 'import';
      playerId: number;
      platform: Platform;
      username: string;
      max: number;
      /** Import everything a report setting needs (last 100 or 500 games, last three months) instead of only new games. */
      scope?: ReportScope;
    }
  | { kind: 'analyse'; playerId: number };

export type JobStage = 'queued' | 'importing' | 'analysing' | 'reporting' | 'done';

export interface JobProgress {
  stage: JobStage;
  imported: number;
  analysed: number;
  total: number;
  /** Positions searched so far in the current game, for a finer progress bar. */
  positionsDone?: number;
  positionsTotal?: number;
}

export interface JobResult {
  imported: number;
  analysed: number;
  failed: number;
  games: number;
}

export const redisConnection = (url: string) => ({ url, maxRetriesPerRequest: null });

export function createQueue(redisUrl: string): Queue<JobData, JobResult> {
  return new Queue<JobData, JobResult>(QUEUE_NAME, {
    connection: redisConnection(redisUrl),
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { age: 24 * 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });
}

export function createQueueEvents(redisUrl: string): QueueEvents {
  return new QueueEvents(QUEUE_NAME, { connection: redisConnection(redisUrl) });
}
