import { describe, expect, it } from 'vitest';
import {
  PgnError,
  nonPawnMaterial,
  openingFamily,
  openingNameFromChessComUrl,
  parseClockComment,
  parseEvalComment,
  parseGame,
  parseTimeControl,
  phaseOf,
  positionKey,
  readPgn,
  splitPgn,
  STANDARD_START_FEN,
  uciToSan,
} from '../src/index.js';
import { OPERA_GAME } from './fixtures.js';

describe('readPgn', () => {
  it('reads headers, moves, comments, NAGs and the result', () => {
    const record = readPgn(`[White "A"]\n[Black "B \\"the Rook\\""]\n\n1. e4 e5 2. Nf3!? {Main line} 2... Nc6 $1 3. Bb5 a6 1-0`);
    expect(record.headers).toEqual({ White: 'A', Black: 'B "the Rook"' });
    expect(record.moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
    expect(record.moves[2]).toMatchObject({ comment: 'Main line', nags: [5] });
    expect(record.moves[3]!.nags).toEqual([1]);
    expect(record.result).toBe('1-0');
  });

  it('skips nested variations, including comments inside them', () => {
    const record = readPgn('1. e4 e5 2. f4 (2. Nf3 Nc6 (2... d6 {Philidor (sort of)}) 3. Bb5) 2... exf4 *');
    expect(record.moves.map((m) => m.san)).toEqual(['e4', 'e5', 'f4', 'exf4']);
    expect(record.result).toBe('*');
  });

  it('handles move numbers glued to moves and castling written with zeros', () => {
    const record = readPgn('1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.0-0 Nf6 5.d3 0-0 1/2-1/2');
    expect(record.moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6', 'd3', 'O-O']);
    expect(record.result).toBe('1/2-1/2');
  });

  it('falls back to the Result header', () => {
    expect(readPgn('[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4#').result).toBe('0-1');
  });
});

describe('splitPgn', () => {
  it('splits a file with several games', () => {
    const games = splitPgn(`[Event "One"]\n\n1. e4 e5 1-0\n\n[Event "Two"]\n[Site "?"]\n\n1. d4 d5 0-1\n`);
    expect(games).toHaveLength(2);
    expect(readPgn(games[1]!).headers.Event).toBe('Two');
  });
});

describe('annotations', () => {
  it('parses clocks', () => {
    expect(parseClockComment('[%clk 0:05:02]')).toBe(302_000);
    expect(parseClockComment('foo [%clk 1:00:00.5] bar')).toBe(3_600_500);
    expect(parseClockComment('no clock')).toBeNull();
  });

  it('parses evals from White’s point of view', () => {
    expect(parseEvalComment('[%eval 0.35]')).toEqual({ cp: 35, mate: null });
    expect(parseEvalComment('[%eval -1.2,24]')).toEqual({ cp: -120, mate: null });
    expect(parseEvalComment('[%eval #-3]')).toEqual({ cp: null, mate: -3 });
  });

  it('parses time controls', () => {
    expect(parseTimeControl('180+2')).toEqual({ initial: 180, increment: 2 });
    expect(parseTimeControl('600')).toEqual({ initial: 600, increment: 0 });
    expect(parseTimeControl('1/259200')).toBeNull();
    expect(parseTimeControl('-')).toBeNull();
  });
});

describe('parseGame', () => {
  it('replays the Opera Game', () => {
    const game = parseGame(OPERA_GAME);
    expect(game.moves).toHaveLength(33);
    expect(game.result).toBe('1-0');
    expect(game.moves.at(-1)).toMatchObject({ san: 'Rd8#', uci: 'd1d8', color: 'w', moveNumber: 17 });
    expect(game.moves[0]!.fenBefore).toBe(STANDARD_START_FEN);
    expect(game.moves[22]).toMatchObject({ san: 'O-O-O', uci: 'e1c1' });
  });

  it('keeps clocks and computes the time each side had to think', () => {
    const game = parseGame(OPERA_GAME);
    expect(game.timeControl).toEqual({ initial: 300, increment: 3 });
    expect(game.moves[0]).toMatchObject({ clockMs: 302_000, timeLeftBeforeMs: 300_000 });
    expect(game.moves[2]).toMatchObject({ clockMs: 298_000, timeLeftBeforeMs: 302_000 });
    expect(game.moves[3]).toMatchObject({ clockMs: 280_000, timeLeftBeforeMs: 301_500 });
    expect(game.moves[2]!.pgnEval).toEqual({ cp: 35, mate: null });
  });

  it('starts from a FEN header', () => {
    const game = parseGame('[FEN "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 30"]\n[SetUp "1"]\n\n30. Rd8# 1-0');
    expect(game.moves[0]).toMatchObject({ san: 'Rd8#', moveNumber: 30, ply: 1 });
  });

  it('numbers moves correctly when Black moves first', () => {
    const game = parseGame('[FEN "3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 41"]\n\n41... Rd1# 0-1');
    expect(game.moves[0]).toMatchObject({ color: 'b', moveNumber: 41 });
  });

  it('reports the ply of an illegal move', () => {
    expect(() => parseGame('1. e4 e5 2. Ke3')).toThrow(PgnError);
    try {
      parseGame('1. e4 e5 2. Ke3');
    } catch (error) {
      expect((error as PgnError).ply).toBe(3);
    }
  });
});

describe('helpers', () => {
  it('converts long algebraic to SAN', () => {
    expect(uciToSan(STANDARD_START_FEN, 'g1f3')).toBe('Nf3');
    expect(uciToSan(STANDARD_START_FEN, 'e2e5')).toBeNull();
  });

  it('builds position keys without move counters', () => {
    expect(positionKey('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1')).toBe(
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -',
    );
  });

  it('finds the game phase', () => {
    expect(nonPawnMaterial(STANDARD_START_FEN)).toBe(62);
    expect(phaseOf(5, STANDARD_START_FEN)).toBe('opening');
    expect(phaseOf(40, STANDARD_START_FEN)).toBe('middlegame');
    expect(phaseOf(5, '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1')).toBe('endgame');
  });

  it('groups openings into families', () => {
    expect(openingFamily('Sicilian Defense: Najdorf Variation')).toBe('Sicilian Defense');
    expect(openingFamily('Italian Game')).toBe('Italian Game');
    expect(openingFamily('Sicilian Defense Open Najdorf Variation')).toBe('Sicilian Defense');
    expect(openingFamily('Queens Pawn Opening Zukertort Variation')).toBe('Queens Pawn Opening');
    expect(openingFamily(null)).toBe('Unknown opening');
    expect(openingNameFromChessComUrl('https://www.chess.com/openings/Sicilian-Defense-Open-Najdorf-Variation-6.Bg5')).toBe(
      'Sicilian Defense Open Najdorf Variation',
    );
    expect(openingNameFromChessComUrl('https://www.chess.com/openings/Old-Benoni-Defense...3.c4-d6-g6')).toBe('Old Benoni Defense');
    expect(openingNameFromChessComUrl('https://www.chess.com/openings/Kings-Indian-Attack-Double-Fianchetto')).toBe(
      "King's Indian Attack Double Fianchetto",
    );
    expect(openingNameFromChessComUrl('https://www.chess.com/openings/Caro-Kann-Defense-Advance-Variation-3...Bf5')).toBe(
      'Caro-Kann Defense Advance Variation',
    );
    expect(openingFamily(openingNameFromChessComUrl('https://www.chess.com/openings/Old-Benoni-Defense...3.c4-d6-g6'))).toBe('Old Benoni Defense');
  });
});
