import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EnginePool,
  MemoryEvalCache,
  UciEngine,
  accuracyFromMoves,
  analyseGame,
  parseGame,
  parseInfoLine,
  terminalEval,
} from '../src/index.js';
import { BLACK_CHECKMATED, MATE_IN_ONE_BLACK, MATE_IN_ONE_WHITE, OPERA_GAME } from './fixtures.js';

const STOCKFISH = process.env.STOCKFISH_PATH ?? '/usr/games/stockfish';
const haveEngine = existsSync(STOCKFISH);

describe('parseInfoLine', () => {
  it('reads score, depth, nodes and the principal variation', () => {
    const info = parseInfoLine('info depth 14 seldepth 16 multipv 1 score cp -26 nodes 88798 nps 441781 pv b8c6 f1b5 a7a6');
    expect(info).toEqual({ depth: 14, cp: -26, nodes: 88798, pv: ['b8c6', 'f1b5', 'a7a6'] });
    expect(parseInfoLine('info depth 3 score mate -2 nodes 10 pv a1a2')).toMatchObject({ mate: -2 });
    expect(parseInfoLine('info depth 9 score cp 30 lowerbound nodes 5')).toBeNull();
    expect(parseInfoLine('info string NNUE evaluation enabled')).toBeNull();
  });
});

describe('terminalEval', () => {
  it('scores checkmate without asking the engine', () => {
    expect(terminalEval(BLACK_CHECKMATED)?.evaluation.cp).toBeGreaterThan(10_000);
    expect(terminalEval(MATE_IN_ONE_WHITE)).toBeNull();
  });
});

describe.skipIf(!haveEngine)('Stockfish', () => {
  let pool: EnginePool;
  beforeAll(async () => {
    pool = await EnginePool.create(() => UciEngine.start({ path: STOCKFISH }), 2);
  });
  afterAll(async () => {
    await pool?.close();
  });

  it('evaluates the starting position as roughly equal', async () => {
    const result = await pool.analyse('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { nodes: 20_000 });
    expect(Math.abs(result.evaluation.cp!)).toBeLessThan(100);
    expect(result.bestUci).toMatch(/^[a-h][1-8][a-h][1-8]$/);
  });

  it('reports mates from White’s point of view', async () => {
    const white = await pool.analyse(MATE_IN_ONE_WHITE, { nodes: 20_000 });
    expect(white).toMatchObject({ evaluation: { mate: 1 }, bestUci: 'd1d8' });
    const black = await pool.analyse(MATE_IN_ONE_BLACK, { nodes: 20_000 });
    expect(black).toMatchObject({ evaluation: { mate: -1 }, bestUci: 'd8d1' });
  });

  it('analyses a full game and reuses the cache on a second run', async () => {
    const game = parseGame(OPERA_GAME);
    const cache = new MemoryEvalCache();
    const progress: number[] = [];
    const first = await analyseGame(game, {
      engine: pool,
      limits: { nodes: 20_000 },
      cache,
      onProgress: (done) => progress.push(done),
    });
    expect(first.moves).toHaveLength(33);
    expect(first.stats.searched).toBe(first.stats.positions - 1); // the final checkmate needs no search
    expect(progress.at(-1)).toBe(first.stats.positions);

    const accuracy = accuracyFromMoves(first.moves);
    expect(accuracy.w!).toBeGreaterThan(accuracy.b!);
    // Mate counts as the 1000-centipawn ceiling, as on Lichess: about a 97.5% win chance.
    expect(first.moves.at(-1)!.winAfter).toBeGreaterThan(97);
    expect(first.moves.filter((m) => m.color === 'b' && m.label === 'blunder').length).toBeGreaterThan(0);

    const second = await analyseGame(game, { engine: pool, limits: { nodes: 20_000 }, cache });
    expect(second.stats.searched).toBe(0);
    expect(second.stats.cacheHits).toBe(first.stats.searched);
  });
});
