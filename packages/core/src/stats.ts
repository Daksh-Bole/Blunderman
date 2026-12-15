export interface Interval {
  low: number;
  high: number;
}

/**
 * Wilson score interval for a proportion. It behaves well with small samples,
 * which matters here: "you lose 70% with the Caro-Kann" over 6 games should not
 * look like a pattern.
 *
 * @param successes Count of successes (may be fractional, e.g. draws counted as half wins).
 * @param trials Number of trials.
 * @param z 1.96 for a 95% interval.
 */
export function wilsonInterval(successes: number, trials: number, z = 1.96): Interval {
  if (trials <= 0) return { low: 0, high: 1 };
  const p = Math.min(1, Math.max(0, successes / trials));
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  const tidy = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1e6) / 1e6;
  return { low: tidy(center - half), high: tidy(center + half) };
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
