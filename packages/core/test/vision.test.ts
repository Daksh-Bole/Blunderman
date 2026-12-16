import { readFileSync, readdirSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { roundHalfEven } from '../src/vision/image.js';
import { findBoard } from '../src/vision/locate.js';
import { SquareNet, WEIGHT_COUNT } from '../src/vision/net.js';
import { recognizeBoard, squareProbabilities } from '../src/vision/recognize.js';

// Written by `python -m blunderman_vision.export_web --fixtures 6`: pictures of boards
// (half inside fake web pages, half drawn with piece sets the model never trained on)
// with what the Python service made of them, so the TypeScript port can be held to it.
const FIXTURES = new URL('./fixtures/vision/', import.meta.url);
const WEIGHTS = new URL('../../../apps/web/public/vision/board-squares.bin', import.meta.url);

interface Case {
  width: number;
  height: number;
  rgba: string;
  box: { x: number; y: number; size: number; method: string };
  probabilities: number[][];
  flipped: boolean;
  fen: string;
  truth: string;
}

const cases = readdirSync(FIXTURES)
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((name) => {
    const fixture = JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8')) as Case;
    const data = new Uint8Array(inflateSync(Buffer.from(fixture.rgba, 'base64')));
    return { name, fixture, image: { width: fixture.width, height: fixture.height, data } };
  });

const bytes = readFileSync(WEIGHTS);
const net = new SquareNet(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4));

describe('board reading in TypeScript', () => {
  it('rounds halves to even, like Python', () => {
    expect([0.5, 1.5, 2.5, -0.5, 40.5, 40.25].map((value) => roundHalfEven(value) + 0)).toEqual([0, 2, 2, 0, 40, 40]);
  });

  it('loads the exported weights', () => {
    expect(bytes.byteLength / 4).toBe(WEIGHT_COUNT);
  });

  it.each(cases)('finds the same board as the Python service in $name', ({ fixture, image }) => {
    expect(findBoard(image)).toEqual(fixture.box);
  });

  it.each(cases)('gives the same square probabilities in $name', ({ fixture, image }) => {
    const probs = squareProbabilities(net, image, findBoard(image));
    let worst = 0;
    probs.forEach((row, i) => row.forEach((p, k) => (worst = Math.max(worst, Math.abs(p - fixture.probabilities[i]![k]!)))));
    expect(worst).toBeLessThan(0.02);
  });

  it('puts both kings on different squares when it cannot see either', () => {
    // A bare board: the network sees no kings, so both are placed by probability.
    const size = 400;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const light = (Math.floor(x / 50) + Math.floor(y / 50)) % 2 === 0;
        data.set(light ? [240, 217, 181, 255] : [181, 136, 99, 255], (y * size + x) * 4);
      }
    }
    const result = recognizeBoard(net, { width: size, height: size, data });
    const kings = result.squares.filter((s) => s.piece === 'wK' || s.piece === 'bK');
    expect(kings.map((s) => s.piece).sort()).toEqual(['bK', 'wK']);
    expect(new Set(kings.map((s) => s.square)).size).toBe(2);
  });

  it.each(cases)('reads the same position in $name', ({ fixture, image }) => {
    const result = recognizeBoard(net, image);
    expect(result.flipped).toBe(fixture.flipped);
    expect(result.fen).toBe(fixture.fen);
    expect(result.placement).toBe(fixture.truth);
  });
});
