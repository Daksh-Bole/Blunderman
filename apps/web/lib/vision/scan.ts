import type { BoardRecognition } from '@blunderman/core/vision';
import type { ScanRequest, ScanResponse } from './worker';

/** Pictures bigger than this on their long side are scaled down first, to bound memory. */
const MAX_SIDE = 4096;

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (result: BoardRecognition) => void; reject: (error: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<ScanResponse>) => {
    const waiter = pending.get(event.data.id);
    if (!waiter) return;
    pending.delete(event.data.id);
    if ('error' in event.data) waiter.reject(new Error(event.data.error));
    else waiter.resolve(event.data.result);
  };
  worker.onerror = (event) => {
    for (const waiter of pending.values()) waiter.reject(new Error(event.message || 'The board reader stopped'));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

async function pixels(file: File): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This file could not be opened as a picture. Try a PNG or JPEG screenshot.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser cannot read pictures.');
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

/** Reads the position from a screenshot, entirely in this browser: the picture is never uploaded. */
export async function scanPictureInBrowser(file: File): Promise<BoardRecognition> {
  const image = await pixels(file);
  const id = nextId++;
  const result = new Promise<BoardRecognition>((resolve, reject) => pending.set(id, { resolve, reject }));
  const request: ScanRequest = { id, ...image };
  getWorker().postMessage(request, [image.data.buffer]);
  return result;
}
