import {
  HttpError,
  NO_COVERAGE,
  REPORT_SCOPES,
  accuracyFromMoves,
  analyzeMoves,
  buildReport,
  coverageAfterDownload,
  coversScope,
  evaluatePositions,
  extractPuzzles,
  gamePositions,
  gamesInScope,
  importChessComGames,
  importLichessGames,
  parseGame,
  positionKey,
  scopeRequest,
  scoreFor,
  type AnalyzedGame,
  type Color,
  type EnginePool,
  type ImportedGame,
  type ParsedGame,
  type ReportScope,
} from '@blunderman/core/browser';
import type { GameDetail, GameSummary, JobProgress, Platform, Puzzle, ReportResponse } from '@/lib/api';
import { localGameId } from '@/lib/ids';
import { startEnginePool } from './engine';
import { browserEvalCache, loadLocalGames, loadLocalPlayer, saveLocalPlayer, type LocalPlayer } from './store';

/**
 * The whole analysis, in the browser: download the player's games straight from Lichess
 * or Chess.com, check every position with Stockfish in Web Workers, and keep the games in
 * this browser. Nothing goes to Blunderman's server, because there is none. Reports are
 * then built from the stored games for the chosen setting (last 100 or 500 games, or the
 * last three months), so switching between settings needs no new download when the
 * games are already there.
 */
/** Fewer nodes than the server's 40,000: the WebAssembly engine is several times slower than native Stockfish. */
export const BROWSER_NODES = 20_000;
const GAMES_PER_BATCH = 4;

export type LocalProgress = JobProgress | { stage: 'starting' };

export interface LocalAnalysisOptions {
  scope: ReportScope;
  nodes?: number;
  signal?: AbortSignal;
  onProgress: (progress: LocalProgress) => void;
}

export interface LocalReport {
  response: ReportResponse;
  games: GameSummary[];
  puzzles: Puzzle[];
}

export class LocalAnalysisError extends Error {}

const siteName = (platform: Platform) => (platform === 'lichess' ? 'Lichess' : 'Chess.com');

function colorOf(game: ImportedGame, username: string): Color | null {
  const me = username.toLowerCase();
  if (game.white.name.toLowerCase() === me) return 'w';
  if (game.black.name.toLowerCase() === me) return 'b';
  return null;
}

async function downloadGames(platform: Platform, username: string, request: { max: number; since?: number }, options: LocalAnalysisOptions) {
  const importer = platform === 'lichess' ? importLichessGames : importChessComGames;
  // Everything the site returned counts towards knowing the history, even games the report leaves out.
  const returned: ImportedGame[] = [];
  const games: { game: ImportedGame; color: Color }[] = [];
  try {
    for await (const game of importer(username, { ...request, userAgent: '', signal: options.signal })) {
      returned.push(game);
      const color = colorOf(game, username);
      if (color && game.result !== '*') games.push({ game, color });
      options.onProgress({ stage: 'importing', imported: games.length, analysed: 0, total: 0 });
    }
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      throw new LocalAnalysisError(`There is no ${siteName(platform)} player called ${username}. Check the spelling and the site.`);
    }
    if (error instanceof HttpError && error.status === 429) {
      throw new LocalAnalysisError('The site is limiting requests right now. Wait a minute and try again.');
    }
    if ((error as Error).name === 'AbortError') throw error;
    throw new LocalAnalysisError(`Could not download the games: ${(error as Error).message}`);
  }
  return { returned, games };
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

const playedTime = (game: { playedAt: string | null }) => (game.playedAt ? Date.parse(game.playedAt) : -Infinity);

/**
 * Downloads the games a setting needs, analyses the ones not stored yet, and stores them.
 * Games already analysed, and positions already searched, are reused.
 */
export async function analyseInBrowser(platform: Platform, username: string, options: LocalAnalysisOptions): Promise<void> {
  const { scope, nodes = BROWSER_NODES, signal, onProgress } = options;
  onProgress({ stage: 'starting' });

  // Load the engines while the games download: both take a few seconds.
  const poolStart = startEnginePool();
  poolStart.catch(() => undefined);
  let pool: EnginePool | null = null;
  try {
    const record = await loadLocalPlayer(platform, username);
    const stored = record ? await loadLocalGames(record.ids) : [];
    const storedIds = new Set(stored.map((game) => String(game.id)));
    const request = scopeRequest(scope);
    const { returned, games: downloaded } = await downloadGames(platform, username, request, options);
    if (downloaded.length === 0 && stored.length === 0) {
      const months = REPORT_SCOPES[scope].months;
      const when = months === null ? 'yet' : `in the last ${months} months`;
      throw new LocalAnalysisError(`${username} has no finished standard games on ${siteName(platform)} ${when}.`);
    }

    const fresh: { game: ImportedGame; color: Color; parsed: ParsedGame; id: string }[] = [];
    const seen = new Set(storedIds);
    for (const { game, color } of downloaded) {
      const id = localGameId(platform, username, game.sourceId);
      if (seen.has(id)) continue;
      seen.add(id);
      try {
        const parsed = parseGame(game.pgn);
        if (parsed.moves.length > 0) fresh.push({ game, color, parsed, id });
      } catch {
        // A game whose moves can't be read is left out, as the server marks it failed.
      }
    }

    const added: GameDetail[] = [];
    if (fresh.length > 0) {
      try {
        pool = await poolStart;
      } catch (error) {
        throw new LocalAnalysisError(`Stockfish could not start in this browser: ${(error as Error).message}`);
      }
      // Stopping closes the engines, which ends the searches under way at once.
      const engines = pool;
      signal?.addEventListener('abort', () => void engines.close(), { once: true });

      const total = fresh.length;
      for (let start = 0; start < fresh.length; start += GAMES_PER_BATCH) {
        if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
        const batch = fresh.slice(start, start + GAMES_PER_BATCH);
        onProgress({ stage: 'analysing', imported: downloaded.length, analysed: added.length, total });
        const fens = batch.flatMap((entry) => gamePositions(entry.parsed));
        const { evals } = await evaluatePositions(fens, {
          engine: pool,
          limits: { nodes },
          cache: browserEvalCache,
          onProgress: (positionsDone, positionsTotal) =>
            onProgress({
              stage: 'analysing',
              imported: downloaded.length,
              analysed: added.length,
              total,
              // Progress counts whole batches, so the bar moves smoothly within one.
              positionsDone: (positionsDone / positionsTotal) * batch.length,
              positionsTotal: 1,
            }),
        });
        for (const entry of batch) {
          const moves = analyzeMoves(entry.parsed, (fen) => evals.get(positionKey(fen)));
          const accuracy = accuracyFromMoves(moves)[entry.color];
          added.push({
            ...summaryOf(entry.id, entry.game, entry.color, accuracy),
            white: entry.game.white,
            black: entry.game.black,
            pgn: entry.game.pgn,
            moves,
          });
        }
      }
    }

    onProgress({ stage: 'reporting', imported: downloaded.length, analysed: added.length, total: added.length });
    const merged = [...added, ...stored].sort((a, b) => playedTime(b) - playedTime(a));
    const newest = downloaded[0] ?? null;
    const now = new Date().toISOString();
    const next: LocalPlayer = {
      player: {
        id: 0,
        platform,
        username: username.toLowerCase(),
        displayName: newest ? (newest.color === 'w' ? newest.game.white.name : newest.game.black.name) : (record?.player.displayName ?? username),
        createdAt: record?.player.createdAt ?? now,
        lastImportAt: now,
      },
      coverage: coverageAfterDownload(record?.coverage ?? NO_COVERAGE, stored[0] ? playedTime(stored[0]) : null, returned, request),
      ids: merged.map((game) => String(game.id)),
      updatedAt: now,
    };
    await saveLocalPlayer(platform, username, next, added);
    onProgress({ stage: 'done', imported: downloaded.length, analysed: added.length, total: added.length });
  } finally {
    const started = pool ?? (await poolStart.catch(() => null));
    await started?.close().catch(() => undefined);
  }
}

const toAnalyzed = (game: GameDetail): AnalyzedGame => ({
  id: String(game.id),
  url: game.url,
  playedAt: game.playedAt,
  playerColor: game.playerColor,
  result: game.result,
  eco: game.eco,
  openingName: game.openingName,
  speed: game.speed,
  opponentName: game.opponentName,
  opponentRating: game.opponentRating,
  accuracy: game.accuracy,
  moves: game.moves,
});

export type LocalReportState =
  | { status: 'none' }
  | { status: 'needs-games'; storedInScope: number }
  | { status: 'empty' }
  | { status: 'ready'; report: LocalReport };

/** The report for one setting from the games stored in this browser, or what is missing for it. */
export async function loadLocalReport(platform: Platform, username: string, scope: ReportScope): Promise<LocalReportState> {
  const record = await loadLocalPlayer(platform, username);
  if (!record) return { status: 'none' };
  const games = await loadLocalGames(record.ids);
  const inScope = gamesInScope(games, scope);
  if (!coversScope(record.coverage, games, scope)) return { status: 'needs-games', storedInScope: inScope.length };
  if (inScope.length === 0) return { status: 'empty' };
  const analysed = inScope.map(toAnalyzed);
  return {
    status: 'ready',
    report: {
      response: {
        player: record.player,
        report: buildReport(analysed),
        generatedAt: record.updatedAt,
        counts: { total: inScope.length, analysed: inScope.length, pending: 0, failed: 0 },
      },
      games: inScope.map(({ white: _white, black: _black, pgn: _pgn, moves: _moves, ...summary }) => summary),
      puzzles: extractPuzzles(analysed),
    },
  };
}
