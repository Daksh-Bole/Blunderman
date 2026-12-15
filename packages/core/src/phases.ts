export type Phase = 'opening' | 'middlegame' | 'endgame';

/** The first 10 moves for each side count as the opening. */
export const OPENING_PLIES = 20;

/**
 * Once the knights, bishops, rooks and queens left on the board add up to this
 * many points or fewer (both sides together, N=B=3, R=5, Q=9), it is an endgame.
 * The starting position has 62.
 */
export const ENDGAME_MATERIAL = 26;

const PIECE_POINTS: Record<string, number> = { n: 3, b: 3, r: 5, q: 9 };

export function nonPawnMaterial(fen: string): number {
  const placement = fen.split(' ')[0] ?? '';
  let total = 0;
  for (const ch of placement.toLowerCase()) total += PIECE_POINTS[ch] ?? 0;
  return total;
}

/** Phase of a move, judged from the position the move was played in. */
export function phaseOf(ply: number, fenBefore: string): Phase {
  if (nonPawnMaterial(fenBefore) <= ENDGAME_MATERIAL) return 'endgame';
  if (ply <= OPENING_PLIES) return 'opening';
  return 'middlegame';
}
