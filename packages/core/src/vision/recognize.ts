/**
 * From a picture to a position, in the browser: a port of services/vision's board.py
 * and squares.py. Find the board, cut it into 64 squares, classify each one with the
 * square network, then tidy the result into a legal position.
 */
import { Chess } from 'chess.js';
import { resizeArea, roundHalfEven, type RgbaImage } from './image.js';
import { findBoard, type BoardBox } from './locate.js';
import { SQUARE_INPUT, SquareNet } from './net.js';

export const SQUARE_CLASSES = ['empty', 'wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'] as const;
const FEN_LETTER: Record<string, string> = { wK: 'K', wQ: 'Q', wR: 'R', wB: 'B', wN: 'N', wP: 'P', bK: 'k', bQ: 'q', bR: 'r', bB: 'b', bN: 'n', bP: 'p' };
/** a8, b8, ... h1: the squares in reading order from White's side. */
const SQUARE_NAMES = Array.from({ length: 64 }, (_, i) => `${'abcdefgh'[i % 8]}${8 - Math.floor(i / 8)}`);
const W_KING = 1;
const B_KING = 7;
const W_PAWN = 6;
const B_PAWN = 12;

export interface SquareReading {
  square: string;
  piece: string | null;
  confidence: number;
}

export interface BoardRecognition {
  fen: string;
  placement: string;
  flipped: boolean;
  box: BoardBox;
  squares: SquareReading[];
  /** Squares read with less than 80% confidence, for the person to check. */
  lowConfidence: string[];
  warnings: string[];
}

/** The 64 squares of the board's box as network input: 3 x 32 x 32 each, RGB / 255 - 0.5. */
export function squareInputs(image: RgbaImage, box: BoardBox): Float32Array[] {
  // A box can reach past the picture's edge by rounding; numpy slicing stops at the edge.
  const width = Math.min(box.size, image.width - box.x);
  const height = Math.min(box.size, image.height - box.y);
  const stepX = width / 8;
  const stepY = height / 8;
  const pixels = new Uint8Array(SQUARE_INPUT * SQUARE_INPUT * 3);
  const plane = SQUARE_INPUT * SQUARE_INPUT;
  const inputs: Float32Array[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const xa = Math.max(0, roundHalfEven(col * stepX));
      const xb = Math.min(width, roundHalfEven((col + 1) * stepX));
      const ya = Math.max(0, roundHalfEven(row * stepY));
      const yb = Math.min(height, roundHalfEven((row + 1) * stepY));
      const input = new Float32Array(3 * plane);
      if (xb > xa && yb > ya) {
        resizeArea(image, box.x + xa, box.y + ya, box.x + xb, box.y + yb, SQUARE_INPUT, pixels);
        for (let i = 0; i < plane; i++) {
          input[i] = pixels[i * 3]! / 255 - 0.5;
          input[plane + i] = pixels[i * 3 + 1]! / 255 - 0.5;
          input[2 * plane + i] = pixels[i * 3 + 2]! / 255 - 0.5;
        }
      } else {
        input.fill(-0.5);
      }
      inputs.push(input);
    }
  }
  return inputs;
}

function softmax(logits: Float32Array): number[] {
  const max = Math.max(...logits);
  const exp = Array.from(logits, (value) => Math.exp(value - max));
  const sum = exp.reduce((a, b) => a + b, 0);
  return exp.map((value) => value / sum);
}

const argmax = (values: number[]) => values.reduce((best, value, index) => (value > values[best]! ? index : best), 0);

/** 64 x 13 class probabilities, top-left square first. */
export function squareProbabilities(net: SquareNet, image: RgbaImage, box: BoardBox): number[][] {
  return squareInputs(image, box).map((input) => softmax(net.logits(input)));
}

/** Boards are usually shown from White's side. If White's pieces sit mostly at the top, assume Black's view. */
function looksFlipped(classes: number[]): boolean {
  let white = 0;
  let black = 0;
  let whiteRows = 0;
  let blackRows = 0;
  classes.forEach((cls, index) => {
    const row = Math.floor(index / 8);
    if (cls >= 1 && cls <= 6) {
      white++;
      whiteRows += row;
    } else if (cls >= 7) {
      black++;
      blackRows += row;
    }
  });
  if (white + black < 4) return false;
  return whiteRows / Math.max(1, white) < blackRows / Math.max(1, black) - 0.5;
}

/** Exactly one king per side and no pawns on the first or last rank, using the next most likely reading. */
function makeLegal(probs: number[][], classes: number[]): string[] {
  const fixes: string[] = [];
  for (const [king, name] of [
    [W_KING, 'white'],
    [B_KING, 'black'],
  ] as const) {
    const found = classes.flatMap((cls, index) => (cls === king ? [index] : []));
    if (found.length === 0) {
      // Never on top of the other king, which a board with no clear kings would otherwise invite.
      const best = argmax(probs.map((p, index) => (classes[index] === W_KING || classes[index] === B_KING ? -1 : p[king]!)));
      classes[best] = king;
      fixes.push(`No ${name} king was clear; placed it on ${SQUARE_NAMES[best]}.`);
    } else if (found.length > 1) {
      const keep = found[argmax(found.map((index) => probs[index]![king]!))]!;
      for (const index of found) {
        if (index === keep) continue;
        const alternatives = [...probs[index]!];
        alternatives[king] = 0;
        classes[index] = argmax(alternatives);
      }
      fixes.push(`Saw more than one ${name} king; kept the clearest.`);
    }
  }
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 56, 57, 58, 59, 60, 61, 62, 63]) {
    if (classes[index] !== W_PAWN && classes[index] !== B_PAWN) continue;
    const alternatives = [...probs[index]!];
    alternatives[W_PAWN] = 0;
    alternatives[B_PAWN] = 0;
    alternatives[W_KING] = 0;
    alternatives[B_KING] = 0;
    classes[index] = argmax(alternatives);
    fixes.push(`A pawn cannot stand on ${SQUARE_NAMES[index]}; read it again.`);
  }
  return fixes;
}

function placementOf(pieces: (string | null)[]): string {
  const rows: string[] = [];
  for (let row = 0; row < 8; row++) {
    let text = '';
    let empty = 0;
    for (let col = 0; col < 8; col++) {
      const piece = pieces[row * 8 + col];
      if (!piece) {
        empty++;
        continue;
      }
      if (empty) text += String(empty);
      empty = 0;
      text += FEN_LETTER[piece];
    }
    if (empty) text += String(empty);
    rows.push(text);
  }
  return rows.join('/');
}

/** Castling rights wherever king and rook still stand on their starting squares. */
function castling(pieces: Map<string, string | null>): string {
  let rights = '';
  if (pieces.get('e1') === 'wK') {
    if (pieces.get('h1') === 'wR') rights += 'K';
    if (pieces.get('a1') === 'wR') rights += 'Q';
  }
  if (pieces.get('e8') === 'bK') {
    if (pieces.get('h8') === 'bR') rights += 'k';
    if (pieces.get('a8') === 'bR') rights += 'q';
  }
  return rights || '-';
}

/** Roughly python-chess's Board.is_valid() for a position read from a picture, with White to move. */
function isPlausible(fen: string, pieces: (string | null)[]): boolean {
  const count = (code: string) => pieces.filter((p) => p === code).length;
  if (count('wK') !== 1 || count('bK') !== 1) return false;
  if (count('wP') > 8 || count('bP') > 8) return false;
  if (pieces.filter((p) => p?.startsWith('w')).length > 16 || pieces.filter((p) => p?.startsWith('b')).length > 16) return false;
  try {
    // With White to move, Black's king must not be in check.
    const asBlack = new Chess(fen.replace(' w ', ' b '), { skipValidation: true });
    return !asBlack.inCheck();
  } catch {
    return false;
  }
}

export function recognizeBoard(net: SquareNet, image: RgbaImage, options: { box?: BoardBox; flipped?: boolean } = {}): BoardRecognition {
  const box = options.box ?? findBoard(image);
  let probs = squareProbabilities(net, image, box);
  let classes = probs.map(argmax);
  const flipped = options.flipped ?? looksFlipped(classes);
  if (flipped) {
    probs = [...probs].reverse();
    classes = [...classes].reverse();
  }
  const warnings = makeLegal(probs, classes);
  const pieces = classes.map((cls) => (cls === 0 ? null : SQUARE_CLASSES[cls]!));
  const placement = placementOf(pieces);
  const byName = new Map(SQUARE_NAMES.map((name, index) => [name, pieces[index]!]));
  const fen = `${placement} w ${castling(byName)} - 0 1`;
  if (!isPlausible(fen, pieces)) warnings.push('The position is not legal as read. Check the highlighted squares.');
  const squares = classes.map((cls, index) => ({
    square: SQUARE_NAMES[index]!,
    piece: pieces[index]!,
    confidence: Math.round(probs[index]![cls]! * 1000) / 1000,
  }));
  return {
    fen,
    placement,
    flipped,
    box,
    squares,
    lowConfidence: classes.flatMap((cls, index) => (probs[index]![cls]! < 0.8 ? [SQUARE_NAMES[index]!] : [])),
    warnings,
  };
}


