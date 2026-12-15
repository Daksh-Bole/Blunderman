import type { FetchLike } from './types.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    message?: string,
  ) {
    super(message ?? `Request to ${url} failed with status ${status}`);
    this.name = 'HttpError';
  }
}

export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function retryAfterMs(response: Response): number | null {
  const header = response.headers.get('retry-after');
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

/**
 * GET with retries: on 429 it waits as long as the server asks (Lichess asks
 * for a full minute), on 5xx and network errors it backs off exponentially.
 * 404 and other client errors fail at once.
 */
export async function fetchWithRetry(
  fetchFn: FetchLike,
  url: string,
  init: RequestInit = {},
  { retries = 3, baseDelayMs = 1000, sleep = defaultSleep }: RetryOptions = {},
): Promise<Response> {
  let attempt = 0;
  for (;;) {
    let response: Response;
    try {
      response = await fetchFn(url, init);
    } catch (error) {
      if (init.signal?.aborted || attempt >= retries) throw error;
      await sleep(baseDelayMs * 2 ** attempt);
      attempt++;
      continue;
    }
    if (response.ok) return response;
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt >= retries) {
      throw new HttpError(response.status, url);
    }
    const wait = response.status === 429 ? (retryAfterMs(response) ?? 60_000) : baseDelayMs * 2 ** attempt;
    await response.body?.cancel().catch(() => undefined);
    await sleep(wait);
    attempt++;
  }
}
