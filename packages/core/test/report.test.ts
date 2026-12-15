import { describe, expect, it } from 'vitest';
import { buildReport, extractPuzzles, type AnalyzedGame } from '../src/index.js';
import { flat, gameFromCurve } from './fixtures.js';

const fixedNow = () => new Date('2026-12-16T00:00:00.000Z');

describe('openings', () => {
  // 20 wins with the Italian as White, 10 losses with the Caro-Kann as Black.
  const games: AnalyzedGame[] = [
    ...Array.from({ length: 20 }, (_, i) =>
      gameFromCurve({ id: `it${i}`, playerColor: 'w', result: '1-0', curve: flat(30), openingName: 'Italian Game: Giuoco Piano' }),
    ),
    ...Array.from({ length: 10 }, (_, i) =>
      gameFromCurve({ id: `ck${i}`, playerColor: 'b', result: '1-0', curve: flat(30), openingName: 'Caro-Kann Defense: Advance Variation' }),
    ),
  ];
  const report = buildReport(games, { now: fixedNow });

  it('summarises the overall score', () => {
    expect(report.overall).toMatchObject({ games: 30, wins: 20, draws: 0, losses: 10 });
    expect(report.overall.score).toBeCloseTo(0.667, 3);
    expect(report.overall.byColor.b).toMatchObject({ games: 10, score: 0 });
  });

  it('flags an opening only when the evidence is strong', () => {
    const caroKann = report.openings.find((o) => o.family === 'Caro-Kann Defense')!;
    expect(caroKann).toMatchObject({ color: 'b', games: 10, losses: 10, verdict: 'weak' });
    expect(caroKann.interval.high).toBeLessThan(report.overall.score!);
    expect(report.openings[0]!.family).toBe('Caro-Kann Defense');
    const italian = report.openings.find((o) => o.family === 'Italian Game')!;
    expect(italian.verdict).toBe('strong');
  });

  it('writes a plain-language headline for the weak opening', () => {
    const headline = report.headlines.find((h) => h.section === 'openings')!;
    expect(headline.title).toBe('The Caro-Kann Defense as Black is costing you points');
    expect(headline.detail).toBe('You score 0% in 10 games with it, against 67% overall.');
  });

  it('does not flag small samples', () => {
    const few = buildReport(
      [
        ...games.slice(0, 20),
        gameFromCurve({ id: 'x1', playerColor: 'b', result: '1-0', curve: flat(30), openingName: 'Dutch Defense' }),
        gameFromCurve({ id: 'x2', playerColor: 'b', result: '1-0', curve: flat(30), openingName: 'Dutch Defense' }),
      ],
      { now: fixedNow },
    );
    expect(few.openings.find((o) => o.family === 'Dutch Defense')!.verdict).toBe('too-few');
  });
});

describe('time trouble', () => {
  // White blunders on every other move once under 10 seconds, never with plenty of time.
  const curve: number[] = [50];
  for (let ply = 1; ply <= 60; ply++) {
    const previous = curve.at(-1)!;
    const whiteMove = ply % 2 === 1;
    if (whiteMove && ply > 40 && ply % 4 === 1) curve.push(previous - 30);
    else if (!whiteMove && previous < 50) curve.push(50);
    else curve.push(previous);
  }
  const games = Array.from({ length: 10 }, (_, i) =>
    gameFromCurve({
      id: `t${i}`,
      playerColor: 'w',
      result: '0-1',
      curve,
      timeLeftMs: (ply) => (ply <= 40 ? 120_000 : 5_000),
    }),
  );
  const report = buildReport(games, { now: fixedNow });

  it('splits moves into clock buckets', () => {
    const [over60, , , under10] = report.timeTrouble.buckets;
    expect(over60).toMatchObject({ id: 'over60', moves: 200, blunders: 0 });
    expect(under10).toMatchObject({ id: 'under10', moves: 100, blunders: 50, blunderRate: 0.5 });
  });

  it('raises a headline and keeps example positions', () => {
    expect(report.timeTrouble.worstRatio).toBeGreaterThan(2);
    expect(report.headlines.some((h) => h.section === 'time')).toBe(true);
    expect(report.timeTrouble.examples.length).toBeGreaterThan(0);
    expect(report.timeTrouble.examples[0]!.timeLeftMs).toBe(5_000);
  });
});

describe('conversion, defence and missed chances', () => {
  const winningThenLost = gameFromCurve({
    id: 'thrown',
    playerColor: 'w',
    result: '0-1',
    // White reaches 92% and then throws it away with one move at ply 5.
    curve: [50, 50, 70, 90, 92, 40, 40, 30, 30, 10, 10],
  });
  const winningAndWon = gameFromCurve({ id: 'won', playerColor: 'w', result: '1-0', curve: [50, 60, 88, 90, 95, 99] });
  const saved = gameFromCurve({ id: 'saved', playerColor: 'b', result: '1/2-1/2', curve: [50, 30, 12, 12, 40, 50] });
  // The opponent hands over 30 points of win chance at ply 2; the player's reply gives it straight back.
  const missed = gameFromCurve({ id: 'missed', playerColor: 'w', result: '1/2-1/2', curve: [50, 50, 80, 50, 50] });
  const report = buildReport([winningThenLost, winningAndWon, saved, missed], { now: fixedNow });

  it('counts winning positions and how many became wins', () => {
    expect(report.conversion).toMatchObject({ opportunities: 2, converted: 1, lost: 1, drawn: 0 });
    expect(report.conversion.examples[0]).toMatchObject({ gameId: 'thrown', ply: 5, winLoss: 52 });
  });

  it('counts lost positions that were saved', () => {
    expect(report.defence).toMatchObject({ lostPositions: 2, saved: 1 });
  });

  it('finds the missed chance', () => {
    expect(report.missedChances.count).toBe(1);
    expect(report.missedChances.examples[0]).toMatchObject({ gameId: 'missed', ply: 3, best: 'Best' });
  });

  it('ignores swings that never change who is better', () => {
    // Already winning at 80%, the opponent's slip takes it to 98%, the reply drops back to 79%: still winning.
    const stillWinning = gameFromCurve({ id: 'swing', playerColor: 'w', result: '1-0', curve: [80, 80, 98, 79, 79] });
    expect(buildReport([stillWinning], { now: fixedNow }).missedChances.count).toBe(0);
  });

  it('records the date range of the sample', () => {
    expect(report.sample).toMatchObject({ games: 4, from: '2026-12-01T10:00:00.000Z' });
    expect(report.generatedAt).toBe('2026-12-16T00:00:00.000Z');
  });
});

describe('phases', () => {
  it('finds the weakest phase when one stands out', () => {
    const curve: number[] = [50];
    for (let ply = 1; ply <= 80; ply++) {
      const previous = curve.at(-1)!;
      const whiteMove = ply % 2 === 1;
      if (whiteMove && ply > 60) curve.push(previous - 8);
      else if (!whiteMove && previous < 50) curve.push(50);
      else curve.push(previous);
    }
    const games = Array.from({ length: 5 }, (_, i) =>
      gameFromCurve({
        id: `p${i}`,
        playerColor: 'w',
        result: '0-1',
        curve,
        phase: (ply) => (ply <= 20 ? 'opening' : ply <= 60 ? 'middlegame' : 'endgame'),
      }),
    );
    const report = buildReport(games, { now: fixedNow });
    expect(report.phases).toMatchObject({ weakest: 'endgame', basis: 'accuracy' });
    expect(report.headlines.find((h) => h.section === 'phases')!.title).toBe('The endgame is your weakest phase');
  });

  it('judges by blunder rate when blunders are common enough to compare', () => {
    // Equal small slips everywhere, but a 25-point blunder every 8th White move in the endgame.
    const curve: number[] = [50];
    for (let ply = 1; ply <= 120; ply++) {
      const previous = curve.at(-1)!;
      const whiteMove = ply % 2 === 1;
      if (whiteMove && ply > 60 && ply % 16 === 1) curve.push(previous - 25);
      else if (whiteMove) curve.push(previous - 1);
      else curve.push(50);
    }
    const games = Array.from({ length: 4 }, (_, i) =>
      gameFromCurve({
        id: `b${i}`,
        playerColor: 'w',
        result: '0-1',
        curve,
        phase: (ply) => (ply <= 20 ? 'opening' : ply <= 60 ? 'middlegame' : 'endgame'),
      }),
    );
    const report = buildReport(games, { now: fixedNow });
    expect(report.phases).toMatchObject({ weakest: 'endgame', basis: 'blunders' });
    expect(report.headlines.find((h) => h.section === 'phases')!.detail).toMatch(/^You blunder [\d.]+ times per 100 moves in the endgame, against 0 in the middlegame\.$/);
  });
});

describe('puzzles', () => {
  it('turns the player’s own big mistakes into puzzles', () => {
    // White's move at ply 3 drops from 55% to 20%; the later drop starts from an already-lost 20%.
    const game = gameFromCurve({ id: 'pz', playerColor: 'w', result: '0-1', curve: [50, 50, 55, 20, 20, 10, 10] });
    const puzzles = extractPuzzles([game]);
    expect(puzzles).toHaveLength(1);
    expect(puzzles[0]).toMatchObject({ gameId: 'pz', ply: 3, solutionSan: 'Best', playedSan: 'm3', theme: 'blunder' });
  });

  it('skips positions that were already lost', () => {
    const game = gameFromCurve({ id: 'lost', playerColor: 'w', result: '0-1', curve: [30, 30, 30, 5, 5] });
    expect(extractPuzzles([game])).toHaveLength(0);
  });
});
