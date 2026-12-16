/// <reference lib="webworker" />
import { SquareNet, recognizeBoard, type BoardRecognition } from '@blunderman/core/vision';

/**
 * Reads boards off the main thread: finding the grid and running the square network
 * on 64 squares takes around a second, which would freeze the page.
 */
export interface ScanRequest {
  id: number;
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type ScanResponse = { id: number; result: BoardRecognition } | { id: number; error: string };

let net: Promise<SquareNet> | null = null;

function loadNet(): Promise<SquareNet> {
  net ??= fetch('/vision/board-squares.bin')
    .then((response) => {
      if (!response.ok) throw new Error(`Could not load the board model (${response.status})`);
      return response.arrayBuffer();
    })
    .then((buffer) => new SquareNet(new Float32Array(buffer)));
  net.catch(() => (net = null));
  return net;
}

self.onmessage = async (event: MessageEvent<ScanRequest>) => {
  const { id, width, height, data } = event.data;
  try {
    const result = recognizeBoard(await loadNet(), { width, height, data });
    (self as DedicatedWorkerGlobalScope).postMessage({ id, result } satisfies ScanResponse);
  } catch (error) {
    (self as DedicatedWorkerGlobalScope).postMessage({ id, error: (error as Error).message } satisfies ScanResponse);
  }
};
