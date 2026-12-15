import { describe, expect, it } from 'vitest';
import {
  centipawnsForWinPercent,
  classifyMove,
  cp,
  gameAccuracy,
  mate,
  moveAccuracy,
  toCentipawns,
  winPercent,
  winPercentWhite,
  wilsonInterval,
} from '../src/index.js';

describe('win chance', () => {
  it('is 50% for an equal position', () => {
    expect(winPercentWhite(cp(0))).toBeCloseTo(50, 10);
  });

  it('is symmetric between the two sides', () => {
    expect(winPercent(cp(150), 'w') + winPercent(cp(150), 'b')).toBeCloseTo(100, 10);
    expect(winPercentWhite(cp(-150))).toBeCloseTo(100 - winPercentWhite(cp(150)), 10);
  });

  it('matches the Lichess curve at a known point', () => {
    // 50 + 50 * (2 / (1 + exp(-0.00368208 * 100)) - 1)
    expect(winPercentWhite(cp(100))).toBeCloseTo(59.1, 1);
  });

  it('caps big scores and treats mate as the ceiling', () => {
    expect(toCentipawns(cp(5000))).toBe(1000);
    expect(toCentipawns(mate(3))).toBe(1000);
    expect(toCentipawns(mate(-2))).toBe(-1000);
    expect(winPercentWhite(mate(1))).toBe(winPercentWhite(cp(1000)));
  });

  it('inverts back to centipawns', () => {
    for (const value of [-600, -120, 0, 35, 420]) {
      expect(centipawnsForWinPercent(winPercentWhite(cp(value)))).toBeCloseTo(value, 6);
    }
  });
});

describe('move accuracy', () => {
  it('is 100 when the move loses nothing', () => {
    expect(moveAccuracy(60, 60)).toBe(100);
    expect(moveAccuracy(60, 70)).toBe(100);
  });

  it('falls as win chance is given away', () => {
    expect(moveAccuracy(60, 55)).toBeGreaterThan(moveAccuracy(60, 40));
    expect(moveAccuracy(90, 10)).toBeLessThan(5);
  });

  it('never leaves 0 to 100', () => {
    expect(moveAccuracy(100, 0)).toBeGreaterThanOrEqual(0);
  });
});

describe('move labels', () => {
  it('uses the win-chance thresholds', () => {
    expect(classifyMove(0, true)).toBe('best');
    expect(classifyMove(2, false)).toBe('good');
    expect(classifyMove(5, false)).toBe('inaccuracy');
    expect(classifyMove(12, false)).toBe('mistake');
    expect(classifyMove(20, false)).toBe('blunder');
  });
});

describe('game accuracy', () => {
  it('is near 100 for a game where nobody gives anything away', () => {
    const steady = Array.from({ length: 41 }, () => 55);
    const accuracy = gameAccuracy(steady);
    expect(accuracy.w).toBeGreaterThan(99);
    expect(accuracy.b).toBeGreaterThan(99);
  });

  it('punishes the side that blunders', () => {
    const curve = [50, 50, 50, 50, 50, 50, 50, 15, 15, 15, 15];
    // ply 7 is White's move from 50 down to 15
    const accuracy = gameAccuracy(curve);
    expect(accuracy.w!).toBeLessThan(accuracy.b!);
  });

  it('returns nothing for an empty game', () => {
    expect(gameAccuracy([50])).toEqual({ w: null, b: null });
  });
});

describe('wilson interval', () => {
  it('matches a hand-computed value', () => {
    const { low, high } = wilsonInterval(5, 10);
    expect(low).toBeCloseTo(0.2366, 3);
    expect(high).toBeCloseTo(0.7634, 3);
  });

  it('stays inside 0 to 1 at the edges', () => {
    expect(wilsonInterval(0, 6).low).toBe(0);
    expect(wilsonInterval(6, 6).high).toBe(1);
    expect(wilsonInterval(0, 6).high).toBeLessThan(0.5);
  });
});
