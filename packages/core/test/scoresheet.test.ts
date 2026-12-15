import { describe, expect, it } from 'vitest';
import { decodeScoresheet, normalizeReading, parseTypedMoves, readingDistance } from '../src/scoresheet.js';

// The same cases as services/vision/tests/test_scoresheet.py, so the two decoders stay in step.
describe('scoresheet decoder', () => {
  it('parses typed moves, dropping numbers, results and comments', () => {
    const plies = parseTypedMoves('1. e4 e5 2.Nf3 {a comment} Nc6 3. Bb5 ? 1-0');
    expect(plies.map((p) => p[0]?.text ?? null)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', null]);
  });

  it('normalises castling and annotations', () => {
    expect(normalizeReading('0-0')).toBe('O-O');
    expect(normalizeReading('o-o-o')).toBe('O-O-O');
    expect(normalizeReading('Nf3!?')).toBe('Nf3');
    expect(normalizeReading('0-0+')).toBe('O-O+');
  });

  it('makes handwriting confusions cheap', () => {
    expect(readingDistance('Bb6', 'Bb5')).toBeLessThan(readingDistance('Bb2', 'Bb5'));
    expect(readingDistance('Nt3', 'Nf3')).toBeLessThan(1);
    expect(readingDistance('cb5', 'cxb5')).toBeLessThan(0.5);
  });

  it('fixes misread moves', () => {
    const text =
      '1. e4 e5 2. Nt3 Nc6 3. Bb6 a6 4. Ba4 Nf6 5. 0-0 Be7 6. Re1 b5 7. Bb3 d6 8. c3 0-0 9. h3 Nb8 10. d4 Nbd7 11. c4 c6 12. cb5 ab5';
    const result = decodeScoresheet(parseTypedMoves(text));
    expect(result.complete).toBe(true);
    expect(result.movetext.startsWith('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7')).toBe(true);
    expect(result.movetext.endsWith('12. cxb5 axb5')).toBe(true);
    const changed = Object.fromEntries(result.moves.filter((m) => m.changed).map((m) => [m.ply, m.san]));
    expect(changed[3]).toBe('Nf3');
    expect(changed[5]).toBe('Bb5');
  });

  it('infers an unreadable move from the next one', () => {
    // Only 1...d5 makes 2. exd5 legal.
    const result = decodeScoresheet(parseTypedMoves('1. e4 ? 2. exd5'));
    expect(result.moves.map((m) => m.san)).toEqual(['e4', 'd5', 'exd5']);
  });

  it('keeps every fitting move open until a later move tells them apart', () => {
    // Twenty replies to 1. e4 fit the next few moves equally well. Only ...Be7 and then
    // ...exd4 show that Black played 1...e5.
    const text = '1. e4 ? 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. d4 exd4';
    const result = decodeScoresheet(parseTypedMoves(text));
    expect(result.moves[1]!.san).toBe('e5');
    expect(result.moves[1]!.confidence).toBeGreaterThan(0.9);
    expect(result.movetext.endsWith('9. d4 exd4')).toBe(true);
  });

  it('offers the moves that fit the rest of the game for an unreadable move', () => {
    // Nothing after the gap says whether the e-pawn went to e5 or e6.
    const result = decodeScoresheet(parseTypedMoves('1. e4 ? 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7'));
    const gap = result.moves[1]!;
    expect(['e5', 'e6']).toContain(gap.san);
    expect(gap.alternatives).toContain(gap.san === 'e5' ? 'e6' : 'e5');
    expect(gap.confidence).toBeLessThan(0.6);
  });

  it('is confident about exact readings and unsure about guesses', () => {
    const result = decodeScoresheet(parseTypedMoves('1. e4 e5 2. Nf3 ?'));
    expect(result.moves[0]!.confidence).toBeGreaterThan(0.8);
    expect(result.moves[3]!.confidence).toBeLessThan(0.5);
  });

  it('uses recognizer probabilities', () => {
    const result = decodeScoresheet([
      [
        { text: 'e4', probability: 0.9 },
        { text: 'e3', probability: 0.1 },
      ],
      [
        { text: 'c5', probability: 0.55 },
        { text: 'e5', probability: 0.45 },
      ],
    ]);
    expect(result.moves.map((m) => m.san)).toEqual(['e4', 'c5']);
  });

  it('starts from a given position', () => {
    const result = decodeScoresheet(parseTypedMoves('Rd8#'), { startFen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1' });
    expect(result.moves[0]!.san).toBe('Rd8#');
    expect(result.movetext).toBe('1. Rd8#');
  });
});
