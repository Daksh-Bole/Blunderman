import {
  accuracyFromMoves,
  coverageAfterDownload,
  scopeRequest,
  analyseGame,
  buildReport,
  extractPuzzles,
  importChessComGames,
  importLichessGames,
  parseGame,
  type EvalCache,
  type ImportOptions,
  type ImportedGame,
  type Platform,
  type PositionAnalyser,
} from '@blunderman/core';
import type { Repository } from '../db/repository.js';
import type { JobData, JobProgress, JobResult } from './queue.js';

export type GameImporter = (username: string, options: ImportOptions) => AsyncIterable<ImportedGame>;

export const defaultImporters: Record<Platform, GameImporter> = {
  lichess: importLichessGames,
  chesscom: importChessComGames,
};

export interface ProcessorDeps {
  repo: Repository;
  engine: PositionAnalyser;
  cache: EvalCache;
  nodes: number;
  importers?: Record<Platform, GameImporter>;
  log?: (message: string, data?: Record<string, unknown>) => void;
}

const IMPORT_BATCH = 25;

/** Runs one job end to end: import new games, analyse every pending game, rebuild the report. */
export async function processJob(
  data: JobData,
  deps: ProcessorDeps,
  onProgress: (progress: JobProgress) => Promise<void> | void,
): Promise<JobResult> {
  const { repo, engine, cache, nodes, importers = defaultImporters, log = () => undefined } = deps;
  const player = await repo.getPlayerById(data.playerId);
  if (!player) throw new Error(`Player ${data.playerId} not found`);

  let imported = 0;
  if (data.kind === 'import') {
    await onProgress({ stage: 'importing', imported, analysed: 0, total: 0 });
    const latest = await repo.latestPlayedAt(player.id, data.platform);
    const coverage = await repo.getCoverage(player.id);
    const request = data.scope ? scopeRequest(data.scope) : { max: data.max, since: latest ? latest.getTime() + 1000 : undefined };
    const since = request.since;
    const importer = importers[data.platform];
    const downloaded: ImportedGame[] = [];
    let batch: ImportedGame[] = [];
    for await (const game of importer(data.username, request)) {
      downloaded.push(game);
      batch.push(game);
      if (batch.length >= IMPORT_BATCH) {
        imported += await repo.insertGames(player.id, data.username, batch);
        batch = [];
        await onProgress({ stage: 'importing', imported, analysed: 0, total: 0 });
      }
    }
    imported += await repo.insertGames(player.id, data.username, batch);
    await repo.setCoverage(player.id, coverageAfterDownload(coverage, latest?.getTime() ?? null, downloaded, request));
    await repo.markImported(player.id);
    log('imported games', { player: player.username, imported, since });
  }

  const pending = await repo.pendingGames(player.id);
  let analysed = 0;
  let failed = 0;
  await onProgress({ stage: 'analysing', imported, analysed, total: pending.length });
  for (const game of pending) {
    try {
      const parsed = parseGame(game.pgn);
      if (parsed.moves.length === 0) throw new Error('Game has no moves');
      let lastReported = 0;
      const { moves } = await analyseGame(parsed, {
        engine,
        cache,
        limits: { nodes },
        onProgress: async (done, total) => {
          // Report at most every 10 positions to keep Redis traffic low.
          if (done - lastReported >= 10 || done === total) {
            lastReported = done;
            await onProgress({ stage: 'analysing', imported, analysed, total: pending.length, positionsDone: done, positionsTotal: total });
          }
        },
      });
      await repo.saveAnalysis(game.id, moves, accuracyFromMoves(moves)[game.playerColor]);
      analysed++;
    } catch (error) {
      failed++;
      await repo.markFailed(game.id, (error as Error).message);
      log('analysis failed', { gameId: game.id, error: (error as Error).message });
    }
    await onProgress({ stage: 'analysing', imported, analysed, total: pending.length });
  }

  await onProgress({ stage: 'reporting', imported, analysed, total: pending.length });
  const games = await repo.loadAnalyzedGames(player.id);
  const report = buildReport(games);
  await repo.saveReport(player.id, report, extractPuzzles(games));
  await onProgress({ stage: 'done', imported, analysed, total: pending.length });
  return { imported, analysed, failed, games: report.sample.games };
}
