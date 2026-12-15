/**
 * Turning scoresheet readings into a legal game. A TypeScript port of the vision
 * service's decoder (services/vision/blunderman_vision/scoresheet.py), so it can also
 * run in the browser.
 *
 * A handwriting recognizer, or a person typing from a scoresheet, gives a few
 * guesses per move, and some are wrong. At any moment only about 30 moves are legal,
 * and a wrong move usually makes the next few impossible. `decodeScoresheet` runs a
 * beam search over the whole game: it scores every legal move against the guesses
 * with an edit distance in which common handwriting confusions are cheap, keeps the
 * best few partial games and returns the most likely legal game.
 */
import { Chess } from 'chess.js';

const CONFUSABLE_PAIRS = [
  'NK', 'NH', 'NM', 'KR', 'KH', 'BR', 'B8', 'BD', 'RP', 'QO', 'Q0', 'O0', 'Qg',
  'ad', 'ao', 'a9', 'bh', 'b6', 'bl', 'ce', 'fl', 'ft', 'g9', 'gq', 'hk', 'hn',
  '17', '1l', '27', '2z', '38', '35', '49', '4h', '5s', '56', '6b', '6G', '7l', '83',
  'x+', 'xy',
];
const CONFUSABLE = new Map<string, Set<string>>();
for (const [a, b] of CONFUSABLE_PAIRS.map((pair) => [pair[0]!, pair[1]!] as const)) {
  if (!CONFUSABLE.has(a)) CONFUSABLE.set(a, new Set());
  if (!CONFUSABLE.has(b)) CONFUSABLE.set(b, new Set());
  CONFUSABLE.get(a)!.add(b);
  CONFUSABLE.get(b)!.add(a);
}
const OPTIONAL_CHARS = new Set(['x', '+', '#', '=']);

export interface Reading {
  text: string;
  probability?: number;
}

export interface DecodedMove {
  ply: number;
  san: string;
  uci: string;
  readings: string[];
  changed: boolean;
  confidence: number;
  alternatives: string[];
}

export interface DecodeResult {
  moves: DecodedMove[];
  startFen: string;
  finalFen: string;
  cost: number;
  complete: boolean;
  stoppedAt: number | null;
  movetext: string;
}

export interface DecodeOptions {
  startFen?: string;
  beamWidth?: number;
  perState?: number;
  editWeight?: number;
  unreadableCost?: number;
}

export function normalizeReading(text: string): string {
  let t = text.trim().replace(/\s+/g, '');
  t = t.replace(/[!?]+$/, '');
  t = t.replace(/(e\.?p\.?)$/, '');
  const suffix = t.endsWith('+') || t.endsWith('#') ? t.at(-1)! : '';
  if (/^[0oO]-?[0oO]-?[0oO]\+?#?$/.test(t)) return `O-O-O${suffix}`;
  if (/^[0oO]-?[0oO]\+?#?$/.test(t)) return `O-O${suffix}`;
  return t;
}

const substitution = (a: string, b: string): number => {
  if (a === b) return 0;
  if (CONFUSABLE.get(a)?.has(b)) return 0.35;
  if (a.toLowerCase() === b.toLowerCase()) return 0.3;
  return 1;
};
const indel = (c: string): number => (OPTIONAL_CHARS.has(c) ? 0.3 : 0.85);

const distanceCache = new Map<string, number>();

/** Weighted edit distance between what was read and a legal move in SAN. */
export function readingDistance(reading: string, san: string): number {
  const key = `${reading}\u0000${san}`;
  const cached = distanceCache.get(key);
  if (cached !== undefined) return cached;
  const a = [...normalizeReading(reading)];
  const b = [...san];
  let previous = [0];
  for (const ch of b) previous.push(previous.at(-1)! + indel(ch));
  for (const ca of a) {
    const current = [previous[0]! + indel(ca)];
    b.forEach((cb, i) => {
      const j = i + 1;
      current.push(Math.min(previous[j]! + indel(ca), current[j - 1]! + indel(cb), previous[j - 1]! + substitution(ca, cb)));
    });
    previous = current;
  }
  const result = previous.at(-1)!;
  if (distanceCache.size > 200_000) distanceCache.clear();
  distanceCache.set(key, result);
  return result;
}

interface State {
  fen: string;
  cost: number;
  moves: { san: string; uci: string }[];
  options: [number, string][][];
}

interface Candidate {
  total: number;
  state: State;
  san: string;
  options: [number, string][];
}

/**
 * Legal moves in SAN, cached by position. chess.js's verbose move list rebuilds every
 * legal move and two FENs for each move, so the decoder asks for SAN strings only and
 * plays out just the moves that survive into the next beam.
 */
function legalMovesCache() {
  const cache = new Map<string, string[]>();
  return (fen: string): string[] => {
    let sans = cache.get(fen);
    if (!sans) {
      sans = new Chess(fen).moves();
      cache.set(fen, sans);
    }
    return sans;
  };
}

function play(state: State, candidate: Candidate): State {
  const chess = new Chess(state.fen);
  const move = chess.move(candidate.san);
  return {
    fen: chess.fen(),
    cost: candidate.total,
    moves: [...state.moves, { san: candidate.san, uci: move.lan }],
    options: [...state.options, candidate.options],
  };
}

const TIE = 1e-9;

/**
 * The next beam: the cheapest candidates, one per position. Candidates that tie with
 * the last one kept stay in too, up to `cap`, so the possibilities for a move that could
 * not be read stay open until a later move tells them apart.
 */
function selectBeam(sorted: Candidate[], width: number, cap: number): State[] {
  const beam: State[] = [];
  const seen = new Set<string>();
  let last = -Infinity;
  for (const candidate of sorted) {
    if (beam.length >= cap || (beam.length >= width && candidate.total > last + TIE)) break;
    const state = play(candidate.state, candidate);
    const position = state.fen.split(' ').slice(0, 4).join(' ');
    if (seen.has(position)) continue;
    seen.add(position);
    beam.push(state);
    last = candidate.total;
  }
  return beam;
}

/** The distinct moves the final beam plays at one ply, cheapest first, with the cost of the best game through each. */
function movesThatFit(beam: State[], ply: number): [number, string][] {
  const best = new Map<string, number>();
  for (const state of beam) {
    const san = state.moves[ply]?.san;
    if (san === undefined) continue;
    const cost = best.get(san);
    if (cost === undefined || state.cost < cost) best.set(san, state.cost);
  }
  return [...best.entries()].map(([san, cost]): [number, string] => [cost, san]).sort((a, b) => a[0] - b[0]);
}

function movetextFrom(startFen: string, moves: { san: string }[]): string {
  const chess = new Chess(startFen);
  const parts: string[] = [];
  for (const move of moves) {
    const number = Number(chess.fen().split(' ')[5]);
    if (chess.turn() === 'w') parts.push(`${number}. ${move.san}`);
    else if (parts.length === 0) parts.push(`${number}... ${move.san}`);
    else parts.push(move.san);
    chess.move(move.san);
  }
  return parts.join(' ');
}

/** The most likely legal game for the given guesses, one list of guesses per ply. */
export function decodeScoresheet(plies: Reading[][], options: DecodeOptions = {}): DecodeResult {
  const { beamWidth = 10, perState = 5, editWeight = 2.5, unreadableCost = 2.0 } = options;
  const startFen = new Chess(options.startFen).fen();
  const legalMoves = legalMovesCache();
  let beam: State[] = [{ fen: startFen, cost: 0, moves: [], options: [] }];
  let stoppedAt: number | null = null;

  for (let ply = 0; ply < plies.length; ply++) {
    const readings = plies[ply]!.filter((r) => r.text.trim() !== '');
    const total = readings.reduce((sum, r) => sum + (r.probability ?? 1), 0) || 1;
    const guesses = readings.map((r) => [normalizeReading(r.text), -Math.log(Math.max((r.probability ?? 1) / total, 1e-6))] as const);

    const expanded: Candidate[] = [];
    for (const state of beam) {
      const legal = legalMoves(state.fen);
      if (legal.length === 0) continue;
      const scored = legal
        .map((san) => {
          let cost = unreadableCost;
          if (guesses.length) {
            cost = Infinity;
            for (const [text, prior] of guesses) cost = Math.min(cost, prior + editWeight * readingDistance(text, san));
          }
          return { cost, san };
        })
        .sort((a, b) => a.cost - b.cost);
      const top: [number, string][] = scored.slice(0, 4).map(({ cost, san }) => [cost, san]);
      // With nothing readable every legal move is equally likely, so keep them all
      // and let the following moves decide which one was played.
      const keep = guesses.length ? scored.slice(0, perState) : scored;
      for (const { cost, san } of keep) expanded.push({ total: state.cost + cost, state, san, options: top });
    }
    if (expanded.length === 0) {
      stoppedAt = ply;
      break;
    }
    expanded.sort((a, b) => a.total - b.total);
    beam = selectBeam(expanded, guesses.length ? beamWidth : beamWidth * 6, beamWidth * 6);
  }

  const best = beam.reduce((a, b) => (b.cost < a.cost ? b : a));
  const sharpness = 2.0; // an exact, unambiguous reading lands near 0.9
  const moves: DecodedMove[] = best.moves.map((move, index) => {
    const texts = plies[index]!.map((r) => r.text);
    const unreadable = texts.every((text) => text.trim() === '');
    let confidence: number;
    let alternatives: string[];
    if (unreadable) {
      // Nothing was read, so the alternatives are the other moves that fit the rest of
      // the game, and the confidence says how much better the chosen one fits.
      const fits = movesThatFit(beam, index);
      const floor = fits[0]![0];
      const weights = fits.map(([cost]) => Math.exp(-sharpness * (cost - floor)));
      const chosen = fits.find(([, san]) => san === move.san)![0];
      confidence = Math.exp(-sharpness * (chosen - floor)) / weights.reduce((a, b) => a + b, 0);
      alternatives = fits.map(([, san]) => san).filter((san) => san !== move.san).slice(0, 3);
    } else {
      const opts = best.options[index]!;
      const weights = opts.map(([cost]) => Math.exp(-sharpness * cost));
      const sum = weights.reduce((a, b) => a + b, 0);
      const listed = opts.find(([, san]) => san === move.san);
      const chosen = listed ? Math.exp(-sharpness * listed[0]) : Math.min(...weights);
      confidence = listed ? chosen / sum : chosen / (sum + chosen);
      alternatives = opts.map(([, san]) => san).filter((san) => san !== move.san).slice(0, 3);
    }
    const top = texts[0] ? normalizeReading(texts[0]) : '';
    return {
      ply: index + 1,
      san: move.san,
      uci: move.uci,
      readings: texts,
      changed: top !== move.san,
      confidence: Math.round(confidence * 1000) / 1000,
      alternatives,
    };
  });

  return {
    moves,
    startFen,
    finalFen: best.fen,
    cost: Math.round(best.cost * 1000) / 1000,
    complete: stoppedAt === null,
    stoppedAt,
    movetext: movetextFrom(startFen, best.moves),
  };
}

const RESULT = /^(1-0|0-1|1\/2-1\/2|½-½|\*)$/;

/** Moves typed from a scoresheet, one reading each. A lone "?" marks a move that could not be read. */
export function parseTypedMoves(text: string): Reading[][] {
  const cleaned = text.replace(/\{[^}]*\}/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/,/g, ' ');
  const plies: Reading[][] = [];
  for (const raw of cleaned.split(/\s+/)) {
    const token = raw.replace(/^\d+\.+/, '');
    if (!token || /^\d+\.*$/.test(token) || RESULT.test(token)) continue;
    plies.push(token === '?' ? [] : [{ text: token }]);
  }
  return plies;
}
