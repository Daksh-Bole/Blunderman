/**
 * Finding the board inside a screenshot; a port of services/vision/blunderman_vision/locate.py.
 *
 * Along a boundary between two columns of squares, the colour flips from light to dark
 * on some rows and from dark to light on others, while ordinary page edges flip one way
 * only. Multiplying the summed positive and negative gradients therefore lights up the
 * seven internal grid lines of a board and little else; the board is where seven evenly
 * spaced lines line up in both directions.
 */
import { gaussianBlurRow, grayscale, median, patchMedian, roundHalfEven, roundTo, sobelProfiles, type RgbaImage } from './image.js';

export interface BoardBox {
  x: number;
  y: number;
  size: number;
  method: 'grid' | 'whole-image';
}

type Hypothesis = [first: number, step: number, score: number];

function profile(positive: Float64Array, negative: Float64Array): Float32Array {
  const values = new Float32Array(positive.length);
  for (let i = 0; i < values.length; i++) values[i] = Math.sqrt(Math.fround(Math.fround(positive[i]!) * Math.fround(negative[i]!)));
  return gaussianBlurRow(values, 1.0);
}

function normalise(values: Float32Array): Float32Array | null {
  let max = 0;
  for (const value of values) if (value > max) max = value;
  if (max <= 0) return null;
  return values.map((value) => value / max);
}

function peaks(norm: Float32Array, threshold: number): number[] {
  const found: number[] = [];
  for (let i = 0; i < norm.length; i++) {
    const left = i > 0 ? norm[i - 1]! : 0;
    const right = i < norm.length - 1 ? norm[i + 1]! : 0;
    if (norm[i]! >= left && norm[i]! > right && norm[i]! >= threshold) found.push(i);
  }
  return found;
}

/** The peak nearest a target; on a tie the lower one, as numpy's argmin picks the first. */
function nearest(sorted: number[], target: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  const after = sorted[lo]!;
  const before = lo > 0 ? sorted[lo - 1]! : undefined;
  if (before !== undefined && Math.abs(before - target) <= Math.abs(after - target)) return before;
  return after;
}

/** Least-squares line through (0, y0) ... (6, y6): numpy.polyfit(arange(7), ys, 1). */
function fitLine(ys: number[]): [slope: number, intercept: number] {
  const n = ys.length;
  const meanX = (n - 1) / 2;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  ys.forEach((y, x) => {
    sxy += (x - meanX) * (y - meanY);
    sxx += (x - meanX) ** 2;
  });
  const slope = sxy / sxx;
  return [slope, meanY - slope * meanX];
}

/** (first line, step, score) for every way 7 evenly spaced peaks can be chosen. */
function gridHypotheses(values: Float32Array, minStep: number, maxStep: number): Hypothesis[] {
  const norm = normalise(values);
  if (!norm) return [];
  const found = peaks(norm, 0.12);
  if (found.length < 7) return [];
  const best = new Map<string, Hypothesis>();
  for (let i = 0; i < found.length; i++) {
    const first = found[i]!;
    for (let j = i + 1; j < found.length; j++) {
      const second = found[j]!;
      for (let gap = 1; gap < 7; gap++) {
        const step = (second - first) / gap;
        if (step < minStep || step > maxStep) continue;
        const tolerance = Math.max(1.5, 0.04 * step);
        const lines: number[] = [];
        for (let k = 0; k < 7; k++) {
          const target = first + k * step;
          const line = nearest(found, target);
          if (Math.abs(line - target) > tolerance) break;
          lines.push(line);
        }
        if (lines.length < 7) continue;
        const [stepFit, firstFit] = fitLine(lines);
        let score = 0;
        for (const line of lines) score = Math.fround(score + norm[line]!);
        const key = `${roundHalfEven(firstFit)},${roundHalfEven(stepFit)}`;
        const existing = best.get(key);
        if (!existing || existing[2] < score) best.set(key, [firstFit, stepFit, score]);
      }
    }
  }
  // A stable sort, so ties keep the order they were found in, as Python's sorted() does.
  return [...best.values()].sort((a, b) => b[2] - a[2]).slice(0, 20);
}

/**
 * Share of the 64 squares whose colour sits with its own colour group (light or dark).
 * Text or a panel edge can line up with the grid one square off; a box shifted by a
 * square then includes a row of page background, which breaks the alternation.
 */
function checkerConsistency(gray: Uint8Array, width: number, x0: number, y0: number, step: number, counts: Uint32Array): number {
  const inset = step * 0.08;
  const even: number[] = [];
  const odd: number[] = [];
  const medians: number[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const ya = Math.trunc(y0 + row * step + inset);
      const yb = Math.trunc(y0 + (row + 1) * step - inset);
      const xa = Math.trunc(x0 + col * step + inset);
      const xb = Math.trunc(x0 + (col + 1) * step - inset);
      const value = patchMedian(gray, width, Math.max(0, xa), Math.max(0, ya), Math.max(0, xb), Math.max(0, yb), counts);
      medians.push(value);
      ((row + col) % 2 === 0 ? even : odd).push(value);
    }
  }
  const a = median(even);
  const b = median(odd);
  if (Math.abs(a - b) < 6) return 0;
  let own = 0;
  medians.forEach((value, index) => {
    const parity = (Math.floor(index / 8) + (index % 8)) % 2 === 0;
    const mine = parity ? a : b;
    const other = parity ? b : a;
    if (Math.abs(value - mine) < Math.abs(value - other)) own++;
  });
  return own / 64;
}

/** Finds a flat, screenshot-style board. Returns null if no grid is found. */
export function locateBoard(image: RgbaImage): BoardBox | null {
  const { width: w, height: h } = image;
  // Inside the board, the clipped rows of a tall page could exceed 2^24 per column; float64 sums keep them exact.
  const gray = grayscale(image);
  const sums = sobelProfiles(gray, w, h);
  const minStep = Math.max(6, Math.min(h, w) / 40);
  const maxStep = Math.min(h, w) / 8 + 1;
  const xs = gridHypotheses(profile(sums.posX, sums.negX), minStep, maxStep).slice(0, 6);
  const ys = gridHypotheses(profile(sums.posY, sums.negY), minStep, maxStep).slice(0, 6);
  const counts = new Uint32Array(256);
  let best: { consistency: number; score: number; box: BoardBox } | null = null;
  for (const [xFirst, xStep, xScore] of xs) {
    for (const [yFirst, yStep, yScore] of ys) {
      if (Math.abs(xStep - yStep) > 0.06 * Math.max(xStep, yStep)) continue;
      const step = (xStep + yStep) / 2;
      // Also try the grid shifted by one square each way, in case an outside edge was taken for a grid line.
      for (const dx of [-1, 0, 1]) {
        for (const dy of [-1, 0, 1]) {
          const x0 = xFirst - step + dx * step;
          const y0 = yFirst - step + dy * step;
          if (x0 < -0.15 * step || y0 < -0.15 * step || x0 + 8 * step > w + 0.15 * step || y0 + 8 * step > h + 0.15 * step) continue;
          const consistency = roundTo(checkerConsistency(gray, w, x0, y0, step, counts), 2);
          const score = Math.fround(Math.fround(xScore + yScore) - 0.5 * (Math.abs(dx) + Math.abs(dy)));
          const size = Math.trunc(roundHalfEven(Math.min(8 * step, w - Math.max(0, x0), h - Math.max(0, y0))));
          const box: BoardBox = { x: roundHalfEven(Math.max(0, x0)), y: roundHalfEven(Math.max(0, y0)), size, method: 'grid' };
          if (!best || consistency > best.consistency || (consistency === best.consistency && score > best.score)) {
            best = { consistency, score, box };
          }
        }
      }
    }
  }
  if (!best || best.consistency < 0.75) return null;
  return best.box;
}

export class BoardNotFoundError extends Error {}

/** The board's square bounding box. Falls back to the whole image when it is already cropped to a board. */
export function findBoard(image: RgbaImage): BoardBox {
  const box = locateBoard(image);
  if (box) return box;
  const { width: w, height: h } = image;
  if (w / h >= 0.85 && w / h <= 1.18) {
    const size = Math.min(h, w);
    return { x: Math.floor((w - size) / 2), y: Math.floor((h - size) / 2), size, method: 'whole-image' };
  }
  throw new BoardNotFoundError('Could not find a chessboard in this image. Crop it to the board and try again.');
}
