/**
 * Win chance and accuracy.
 *
 * The formulas follow what Lichess publishes at https://lichess.org/page/accuracy,
 * so the numbers Blunderman shows line up with what players already see there.
 */

export type Color = 'w' | 'b';

/** An engine evaluation from White's point of view. Exactly one of `cp` and `mate` is set. */
export interface Evaluation {
  /** Centipawns; positive means White is better. */
  cp: number | null;
  /** Moves until mate; positive means White mates, negative means Black mates. */
  mate: number | null;
}

/** Centipawn scores are capped at this size before converting to win chance, as Lichess does. */
export const CP_CEILING = 1000;

/** Score given to a position where the side to move is already checkmated. */
export const CHECKMATED_CP = 100_000;

const WIN_MULTIPLIER = -0.00368208;

export const cp = (value: number): Evaluation => ({ cp: value, mate: null });
export const mate = (moves: number): Evaluation => ({ cp: null, mate: moves });

export const opposite = (color: Color): Color => (color === 'w' ? 'b' : 'w');

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Centipawns from White's view, with mate scores and huge scores capped at the ceiling. */
export function toCentipawns(evaluation: Evaluation): number {
  if (evaluation.mate !== null) {
    if (evaluation.mate === 0) return 0;
    return evaluation.mate > 0 ? CP_CEILING : -CP_CEILING;
  }
  return clamp(evaluation.cp ?? 0, -CP_CEILING, CP_CEILING);
}

/** White's chance of winning, 0 to 100. */
export function winPercentWhite(evaluation: Evaluation): number {
  const centipawns = toCentipawns(evaluation);
  const chances = 2 / (1 + Math.exp(WIN_MULTIPLIER * centipawns)) - 1;
  return 50 + 50 * clamp(chances, -1, 1);
}

/** The given side's chance of winning, 0 to 100. */
export function winPercent(evaluation: Evaluation, color: Color): number {
  const white = winPercentWhite(evaluation);
  return color === 'w' ? white : 100 - white;
}

/** Inverse of the win-chance curve: the centipawn score that gives White this win chance. */
export function centipawnsForWinPercent(whiteWinPercent: number): number {
  const w = clamp(whiteWinPercent, 0.01, 99.99);
  return -Math.log(100 / w - 1) / -WIN_MULTIPLIER;
}

/** Accuracy of a single move, 0 to 100, from the mover's win chance before and after it. */
export function moveAccuracy(winBefore: number, winAfter: number): number {
  if (winAfter >= winBefore) return 100;
  const loss = winBefore - winAfter;
  const raw = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return clamp(raw, 0, 100);
}

export type MoveLabel = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

/** Win-chance points a move has to give away to earn each label. Tunable. */
export const LABEL_THRESHOLDS = {
  inaccuracy: 5,
  mistake: 10,
  blunder: 20,
} as const;

export function classifyMove(winLoss: number, playedBestMove: boolean): MoveLabel {
  if (winLoss >= LABEL_THRESHOLDS.blunder) return 'blunder';
  if (winLoss >= LABEL_THRESHOLDS.mistake) return 'mistake';
  if (winLoss >= LABEL_THRESHOLDS.inaccuracy) return 'inaccuracy';
  return playedBestMove ? 'best' : 'good';
}

function standardDeviation(values: number[]): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Game accuracy for each side, in the style of Lichess: the average of a
 * volatility-weighted mean and a harmonic mean of the move accuracies.
 *
 * @param whiteWinPercents White's win chance at every position of the game, starting position first.
 * @param firstMover Side that made the first move in the list.
 */
export function gameAccuracy(
  whiteWinPercents: number[],
  firstMover: Color = 'w',
): Record<Color, number | null> {
  const moveCount = whiteWinPercents.length - 1;
  if (moveCount < 1) return { w: null, b: null };

  const windowSize = clamp(Math.floor(moveCount / 10), 2, 8);
  const windows: number[][] = [];
  const padding = Math.max(0, Math.min(windowSize, whiteWinPercents.length) - 2);
  for (let i = 0; i < padding; i++) windows.push(whiteWinPercents.slice(0, windowSize));
  for (let start = 0; start + windowSize <= whiteWinPercents.length; start++) {
    windows.push(whiteWinPercents.slice(start, start + windowSize));
  }
  const weights = windows.map((window) => clamp(standardDeviation(window), 0.5, 12));

  const perColor: Record<Color, { accuracy: number; weight: number }[]> = { w: [], b: [] };
  for (let i = 0; i < moveCount; i++) {
    const mover: Color = i % 2 === 0 ? firstMover : opposite(firstMover);
    const before = whiteWinPercents[i]!;
    const after = whiteWinPercents[i + 1]!;
    const accuracy = mover === 'w' ? moveAccuracy(before, after) : moveAccuracy(100 - before, 100 - after);
    perColor[mover].push({ accuracy, weight: weights[i] ?? 1 });
  }

  const summarize = (entries: { accuracy: number; weight: number }[]): number | null => {
    if (entries.length === 0) return null;
    const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0);
    const weighted = entries.reduce((sum, e) => sum + e.accuracy * e.weight, 0) / totalWeight;
    // A single 0% move would make the harmonic mean 0, so each move counts as at least 1%.
    const harmonic = entries.length / entries.reduce((sum, e) => sum + 1 / Math.max(e.accuracy, 1), 0);
    return (weighted + harmonic) / 2;
  };

  return { w: summarize(perColor.w), b: summarize(perColor.b) };
}
