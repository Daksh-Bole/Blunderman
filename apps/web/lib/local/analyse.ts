import {
  HttpError,
  accuracyFromMoves,
  analyzeMoves,
  buildReport,
  evaluatePositions,
  extractPuzzles,
  gamePositions,
  importChessComGames,
  importLichessGames,
  parseGame,
  positionKey,
  scoreFor,
  type AnalyzedGame,
  type Color,
  type EnginePool,
  type ImportedGame,
  type ParsedGame,
} from '@blunderman/core/browser';
import type { GameDetail, GameSummary, JobProgress, Platform } from '@/lib/api';
import { localGameId } from '@/lib/ids';
import { startEnginePool } from './engine';
import { browserEvalCache, saveLocalReport, type LocalReport } from './store';

/**
 * The whole analysis, in the browser: download the player's games straight from Lichess
 * or Chess.com, check every position with Stockfish in Web Workers, build the report
 * and keep it in this browser. Nothing goes to Blunderman's server, because there is none.
 */
export const BROWSER_MAX_GAMES = 100;
/** Fewer nodes than the server's 40,000: the WebAssembly engine is several times slower than native Stockfish. */
export const BROWSER_NODES = 20_000;
const GAMES_PER_BATCH = 4;

export type LocalProgress = JobProgress | { stage: 'starting' };

export interface LocalAnalysisOptions {
  max?: number;
  nodes?: number;
  signal?: AbortSignal;
  onProgress: (progress: LocalProgress) => void;
}


export class LocalAnalysisError extends Error {}

function colorOf(game: ImportedGame, username: string): Color | null {
  const me = username.toLowerCase();
  if (game.white.name.toLowerCase() === me) return 'w';
  if (game.black.name.toLowerCase() === me) return 'b';
  return null;
}

async function downloadGames(platform: Platform, username: string, max: number, options: LocalAnalysisOptions) {
  const importer = platform === 'lichess' ? importLichessGames : importChessComGames;
  const games: { game: ImportedGame; color: Color }[] = [];
  try {
    for await (const game of importer(username, { max, userAgent: '', signal: options.signal })) {
      const color = colorOf(game, username);
      if (!color || game.result === '*') continue;
      games.push({ game, color });
      options.onProgress({ stage: 'importing', imported: games.length, analysed: 0, total: 0 });
    }
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      throw new LocalAnalysisError(`There is no ${platform === 'lichess' ? 'Lichess' : 'Chess.com'} player called ${username}. Check the spelling and the site.`);
    }
    if (error instanceof HttpError && error.status === 429) {
      throw new LocalAnalysisError('The site is limiting requests right now. Wait a minute and try again.');
    }
    if ((error as Error).name === 'AbortError') throw error;
    throw new LocalAnalysisError(`Could not download the games: ${(error as Error).message}`);
  }
  return games;
}

function summaryOf(id: string, game: ImportedGame, color: Color, accuracy: number | null): GameSummary {
  const opponent = color === 'w' ? game.black : game.white;
  return {
    id,
    source: game.source,
    url: game.url,
    playedAt: game.playedAt,
    speed: game.speed,
    playerColor: color,
    opponentName: opponent.name,
    opponentRating: opponent.rating,
    result: game.result,
    score: scoreFor(game.result, color),
    openingName: game.openingName,
    eco: game.eco,
    analysisStatus: 'done',
    accuracy,
  };
}

export async function analyseInBrowser(platform: Platform, username: string, options: LocalAnalysisOptions): Promise<LocalReport> {
  const { max = BROWSER_MAX_GAMES, nodes = BROWSER_NODES, signal, onProgress } = options;
  onProgress({ stage: 'starting' });

  // Load the engines while the games download: both take a few seconds.
  const poolStart = startEnginePool();
  poolStart.catch(() => undefined);
  let pool: EnginePool | null = null;
  try {
    const downloaded = await downloadGames(platform, username, max, options);
    if (downloaded.length === 0) {
      throw new LocalAnalysisError(`${username} has no finished standard games on ${platform === 'lichess' ? 'Lichess' : 'Chess.com'} yet.`);
    }
    try {
      pool = await poolStart;
    } catch (error) {
      throw new LocalAnalysisError(`Stockfish could not start in this browser: ${(error as Error).message}`);
    }
    // Stopping closes the engines, which ends the searches under way at once.
    const engines = pool;
    signal?.addEventListener('abort', () => void engines.close(), { once: true });

    const parsed: { game: ImportedGame; color: Color; parsed: ParsedGame; id: string }[] = [];
    downloaded.forEach(({ game, color }, index) => {
      try {
        const result = parseGame(game.pgn);
        if (result.moves.length > 0) parsed.push({ game, color, parsed: result, id: localGameId(platform, username, index) });
      } catch {
        // A game whose moves can't be read is left out, as the server marks it failed.
      }
    });

    const analysed: { entry: (typeof parsed)[number]; game: AnalyzedGame }[] = [];
    const total = parsed.length;
    for (let start = 0; start < parsed.length; start += GAMES_PER_BATCH) {
      if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      const batch = parsed.slice(start, start + GAMES_PER_BATCH);
      onProgress({ stage: 'analysing', imported: downloaded.length, analysed: analysed.length, total });
      const fens = batch.flatMap((entry) => gamePositions(entry.parsed));
      const { evals } = await evaluatePositions(fens, {
        engine: pool,
        limits: { nodes },
        cache: browserEvalCache,
        onProgress: (positionsDone, positionsTotal) =>
          onProgress({
            stage: 'analysing',
            imported: downloaded.length,
            analysed: analysed.length,
            // Progress counts whole batches, so the bar moves smoothly within one.
            total,
            positionsDone: (positionsDone / positionsTotal) * batch.length,
            positionsTotal: 1,
          }),
      });
      for (const entry of batch) {
        const moves = analyzeMoves(entry.parsed, (fen) => evals.get(positionKey(fen)));
        const accuracy = accuracyFromMoves(moves)[entry.color];
        const opponent = entry.color === 'w' ? entry.game.black : entry.game.white;
        analysed.push({
          entry,
          game: {
            id: entry.id,
            url: entry.game.url,
            playedAt: entry.game.playedAt,
            playerColor: entry.color,
            result: entry.game.result,
            eco: entry.game.eco,
            openingName: entry.game.openingName,
            speed: entry.game.speed,
            opponentName: opponent.name,
            opponentRating: opponent.rating,
            accuracy,
            moves,
          },
        });
      }
    }

    onProgress({ stage: 'reporting', imported: downloaded.length, analysed: analysed.length, total });
    const games = analysed.map((a) => a.game);
    const report = buildReport(games);
    const puzzles = extractPuzzles(games);
    const summaries = analysed.map(({ entry, game }) => summaryOf(entry.id, entry.game, entry.color, game.accuracy ?? null));
    const details: GameDetail[] = analysed.map(({ entry, game }, index) => ({
      ...summaries[index]!,
      white: entry.game.white,
      black: entry.game.black,
      pgn: entry.game.pgn,
      moves: game.moves,
    }));
    const first = downloaded[0]!;
    const now = new Date().toISOString();
    const local: LocalReport = {
      response: {
        player: {
          id: 0,
          platform,
          username: username.toLowerCase(),
          displayName: first.color === 'w' ? first.game.white.name : first.game.black.name,
          createdAt: now,
          lastImportAt: now,
        },
        report,
        generatedAt: now,
        counts: { total: downloaded.length, analysed: analysed.length, pending: 0, failed: downloaded.length - analysed.length },
      },
      games: summaries,
      puzzles,
    };
    await saveLocalReport(platform, username, local, details);
    onProgress({ stage: 'done', imported: downloaded.length, analysed: analysed.length, total });
    return local;
  } finally {
    const started = pool ?? (await poolStart.catch(() => null));
    await started?.close().catch(() => undefined);
  }
}
