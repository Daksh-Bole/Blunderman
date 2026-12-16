/**
 * Pixel helpers for reading boards in the browser, written to give the same numbers as
 * the OpenCV calls in services/vision, so the TypeScript port and the Python service
 * agree on the same picture.
 */

/** RGBA pixels, as a canvas's ImageData holds them. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** Python's round(): halves go to the even neighbour. */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Python's round(value, digits) for the two-decimal scores the board finder compares. */
export function roundTo(value: number, digits: number): number {
  const scale = 10 ** digits;
  return roundHalfEven(value * scale) / scale;
}

/** OpenCV's 8-bit RGB to grey conversion: fixed point with 14 fractional bits. */
export function grayscale(image: RgbaImage): Uint8Array {
  const { width, height, data } = image;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (data[p]! * 4899 + data[p + 1]! * 9617 + data[p + 2]! * 1868 + 8192) >> 14;
  }
  return gray;
}

/** OpenCV's default border, BORDER_REFLECT_101: -1 maps to 1 and n to n - 2. */
const reflect101 = (index: number, length: number) => {
  if (length === 1) return 0;
  if (index < 0) return -index;
  if (index >= length) return 2 * length - index - 2;
  return index;
};

/**
 * Sums of the positive and negative parts of the 3x3 Sobel gradients: across columns
 * for the horizontal gradient (one value per x) and across rows for the vertical one
 * (one value per y). The board finder needs nothing else from the gradients.
 */
export function sobelProfiles(gray: Uint8Array, width: number, height: number) {
  const posX = new Float64Array(width);
  const negX = new Float64Array(width);
  const posY = new Float64Array(height);
  const negY = new Float64Array(height);
  const left = new Int32Array(width);
  const right = new Int32Array(width);
  for (let x = 0; x < width; x++) {
    left[x] = reflect101(x - 1, width);
    right[x] = reflect101(x + 1, width);
  }
  for (let y = 0; y < height; y++) {
    const up = reflect101(y - 1, height) * width;
    const mid = y * width;
    const down = reflect101(y + 1, height) * width;
    let rowPos = 0;
    let rowNeg = 0;
    for (let x = 0; x < width; x++) {
      const l = left[x]!;
      const r = right[x]!;
      const gx = gray[up + r]! + 2 * gray[mid + r]! + gray[down + r]! - (gray[up + l]! + 2 * gray[mid + l]! + gray[down + l]!);
      const gy = gray[down + l]! + 2 * gray[down + x]! + gray[down + r]! - (gray[up + l]! + 2 * gray[up + x]! + gray[up + r]!);
      if (gx > 0) posX[x] = posX[x]! + gx;
      else negX[x] = negX[x]! - gx;
      if (gy > 0) rowPos += gy;
      else rowNeg -= gy;
    }
    posY[y] = rowPos;
    negY[y] = rowNeg;
  }
  return { posX, negX, posY, negY };
}

/** OpenCV's Gaussian kernel for a sigma and size, normalised, as float32. */
function gaussianKernel(size: number, sigma: number): Float64Array {
  const kernel = new Float64Array(size);
  const centre = (size - 1) / 2;
  let sum = 0;
  for (let i = 0; i < size; i++) {
    kernel[i] = Math.exp(-((i - centre) ** 2) / (2 * sigma * sigma));
    sum += kernel[i]!;
  }
  for (let i = 0; i < size; i++) kernel[i] = Math.fround(kernel[i]! / sum);
  return kernel;
}

/** cv2.GaussianBlur(row, (0, 0), sigma) on a single row of float32 values. */
export function gaussianBlurRow(values: Float32Array, sigma: number): Float32Array {
  // OpenCV sizes a float kernel as round(sigma * 4 * 2 + 1), made odd.
  const size = Math.round(sigma * 8 + 1) | 1;
  const kernel = gaussianKernel(size, sigma);
  const half = (size - 1) / 2;
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    for (let k = 0; k < size; k++) sum += kernel[k]! * values[reflect101(i + k - half, values.length)]!;
    out[i] = sum;
  }
  return out;
}

/** Median of the integer grey values in a rectangle, by counting (values are 0 to 255). */
export function patchMedian(gray: Uint8Array, width: number, x0: number, y0: number, x1: number, y1: number, counts: Uint32Array): number {
  const n = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  if (n === 0) return 0;
  counts.fill(0);
  for (let y = y0; y < y1; y++) {
    const row = y * width;
    for (let x = x0; x < x1; x++) counts[gray[row + x]!]!++;
  }
  // numpy's median: the middle value, or the mean of the two middle values.
  const lowRank = Math.floor((n - 1) / 2);
  const highRank = Math.floor(n / 2);
  let seen = 0;
  let low = -1;
  for (let value = 0; value < 256; value++) {
    seen += counts[value]!;
    if (low < 0 && seen > lowRank) low = value;
    if (seen > highRank) return (low + value) / 2;
  }
  return low;
}

/** Median of a list of numbers, numpy style. */
export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) return Number.NaN;
  return n % 2 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2;
}

/**
 * Resizes one rectangle of an image to size x size RGB, the way cv2.resize with
 * INTER_AREA does when shrinking: each output pixel averages the input pixels it
 * covers, weighted by how much of each it covers. Rectangles smaller than the output
 * are scaled up bilinearly, as OpenCV does.
 */
export function resizeArea(image: RgbaImage, x0: number, y0: number, x1: number, y1: number, size: number, out: Uint8Array): void {
  const srcW = x1 - x0;
  const srcH = y1 - y0;
  if (srcW < size || srcH < size) return resizeBilinear(image, x0, y0, srcW, srcH, size, out);
  const xs = areaTable(srcW, size);
  const ys = areaTable(srcH, size);
  const { width, data } = image;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const [sy, wy] of ys[dy]!) {
        const row = (y0 + sy) * width;
        for (const [sx, wx] of xs[dx]!) {
          const p = (row + x0 + sx) * 4;
          const w = wy * wx;
          r += w * data[p]!;
          g += w * data[p + 1]!;
          b += w * data[p + 2]!;
        }
      }
      const o = (dy * size + dx) * 3;
      out[o] = clamp8(r);
      out[o + 1] = clamp8(g);
      out[o + 2] = clamp8(b);
    }
  }
}

const clamp8 = (value: number) => Math.min(255, Math.max(0, roundHalfEven(value)));

/** For each output pixel, the input pixels it covers and their weights (OpenCV's computeResizeAreaTab). */
function areaTable(source: number, size: number): [number, number][][] {
  const scale = source / size;
  const table: [number, number][][] = [];
  for (let d = 0; d < size; d++) {
    const entries: [number, number][] = [];
    const f1 = d * scale;
    const f2 = f1 + scale;
    let s2 = Math.floor(f2);
    let s1 = Math.ceil(f1);
    s2 = Math.min(s2, source - 1);
    s1 = Math.min(s1, s2);
    const cell = Math.min(scale, source - f1);
    if (s1 - f1 > 1e-3) entries.push([s1 - 1, (s1 - f1) / cell]);
    for (let s = s1; s < s2; s++) entries.push([s, 1 / cell]);
    if (f2 - s2 > 1e-3) entries.push([s2, Math.min(Math.min(f2 - s2, 1), cell) / cell]);
    table.push(entries);
  }
  return table;
}

function resizeBilinear(image: RgbaImage, x0: number, y0: number, srcW: number, srcH: number, size: number, out: Uint8Array): void {
  const { width, data } = image;
  for (let dy = 0; dy < size; dy++) {
    const fy = Math.min(Math.max((dy + 0.5) * (srcH / size) - 0.5, 0), srcH - 1);
    const sy = Math.floor(fy);
    const ty = fy - sy;
    const sy1 = Math.min(sy + 1, srcH - 1);
    for (let dx = 0; dx < size; dx++) {
      const fx = Math.min(Math.max((dx + 0.5) * (srcW / size) - 0.5, 0), srcW - 1);
      const sx = Math.floor(fx);
      const tx = fx - sx;
      const sx1 = Math.min(sx + 1, srcW - 1);
      for (let c = 0; c < 3; c++) {
        const at = (yy: number, xx: number) => data[((y0 + yy) * width + x0 + xx) * 4 + c]!;
        const top = at(sy, sx) * (1 - tx) + at(sy, sx1) * tx;
        const bottom = at(sy1, sx) * (1 - tx) + at(sy1, sx1) * tx;
        out[(dy * size + dx) * 3 + c] = clamp8(top * (1 - ty) + bottom * ty);
      }
    }
  }
}
