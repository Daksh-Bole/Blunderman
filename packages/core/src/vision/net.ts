/**
 * The square classifier's forward pass, in plain TypeScript: no ML runtime needed.
 *
 * SquareNet (services/vision/blunderman_vision/model.py) is three blocks of two 3x3
 * convolutions with ReLU, max pooling between blocks, global average pooling and one
 * linear layer: 163k parameters, about 22 million multiply-adds per square. The
 * exported weights already have batch normalisation folded into the convolutions
 * (python -m blunderman_vision.export_web writes them, float32, in this order).
 */

export const SQUARE_INPUT = 32;
const CONVS: [inChannels: number, outChannels: number][] = [
  [3, 24],
  [24, 24],
  [24, 48],
  [48, 48],
  [48, 96],
  [96, 96],
];
const POOL_AFTER = new Set([1, 3]);
const CLASS_COUNT = 13;
export const WEIGHT_COUNT = CONVS.reduce((sum, [cin, cout]) => sum + cout * cin * 9 + cout, 0) + CLASS_COUNT * 96 + CLASS_COUNT;

interface Layer {
  weight: Float32Array;
  bias: Float32Array;
}

export class SquareNet {
  private readonly convs: Layer[];
  private readonly dense: Layer;

  constructor(weights: Float32Array) {
    if (weights.length !== WEIGHT_COUNT) throw new Error(`Expected ${WEIGHT_COUNT} weights, got ${weights.length}`);
    let offset = 0;
    const take = (count: number) => {
      const part = weights.subarray(offset, offset + count);
      offset += count;
      return part;
    };
    this.convs = CONVS.map(([cin, cout]) => ({ weight: take(cout * cin * 9), bias: take(cout) }));
    this.dense = { weight: take(CLASS_COUNT * 96), bias: take(CLASS_COUNT) };
  }

  /** Class scores (logits) for one 3 x 32 x 32 square, channels first, values RGB / 255 - 0.5. */
  logits(input: Float32Array): Float32Array {
    let size = SQUARE_INPUT;
    let x = input;
    this.convs.forEach((layer, index) => {
      const [cin, cout] = CONVS[index]!;
      x = conv3x3Relu(x, cin, cout, size, layer);
      if (POOL_AFTER.has(index)) {
        x = maxPool2(x, cout, size);
        size /= 2;
      }
    });
    const channels = CONVS.at(-1)![1];
    const plane = size * size;
    const pooled = new Float32Array(channels);
    for (let c = 0; c < channels; c++) {
      let sum = 0;
      for (let i = 0; i < plane; i++) sum += x[c * plane + i]!;
      pooled[c] = sum / plane;
    }
    const out = new Float32Array(CLASS_COUNT);
    for (let k = 0; k < CLASS_COUNT; k++) {
      let sum = this.dense.bias[k]!;
      for (let c = 0; c < channels; c++) sum += this.dense.weight[k * channels + c]! * pooled[c]!;
      out[k] = sum;
    }
    return out;
  }
}

/**
 * A 3x3 convolution with one pixel of zero padding, then ReLU. Each output row is built
 * in a small accumulator from three input rows at a time, three taps per multiply-add
 * line, which keeps the inner loop long and the memory traffic low.
 */
function conv3x3Relu(input: Float32Array, cin: number, cout: number, size: number, { weight, bias }: Layer): Float32Array {
  const plane = size * size;
  const out = new Float32Array(cout * plane);
  const acc = new Float64Array(size);
  const last = size - 1;
  for (let co = 0; co < cout; co++) {
    const b = bias[co]!;
    for (let y = 0; y < size; y++) {
      acc.fill(b);
      for (let ci = 0; ci < cin; ci++) {
        const wBase = (co * cin + ci) * 9;
        for (let ky = 0; ky < 3; ky++) {
          const iy = y + ky - 1;
          if (iy < 0 || iy > last) continue;
          const row = ci * plane + iy * size;
          const w0 = weight[wBase + ky * 3]!;
          const w1 = weight[wBase + ky * 3 + 1]!;
          const w2 = weight[wBase + ky * 3 + 2]!;
          acc[0] = acc[0]! + w1 * input[row]! + w2 * input[row + 1]!;
          for (let x = 1; x < last; x++) {
            acc[x] = acc[x]! + w0 * input[row + x - 1]! + w1 * input[row + x]! + w2 * input[row + x + 1]!;
          }
          acc[last] = acc[last]! + w0 * input[row + last - 1]! + w1 * input[row + last]!;
        }
      }
      const o = co * plane + y * size;
      for (let x = 0; x < size; x++) out[o + x] = acc[x]! > 0 ? acc[x]! : 0;
    }
  }
  return out;
}

function maxPool2(input: Float32Array, channels: number, size: number): Float32Array {
  const half = size / 2;
  const out = new Float32Array(channels * half * half);
  for (let c = 0; c < channels; c++) {
    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        const i = c * size * size + 2 * y * size + 2 * x;
        out[c * half * half + y * half + x] = Math.max(input[i]!, input[i + 1]!, input[i + size]!, input[i + size + 1]!);
      }
    }
  }
  return out;
}
