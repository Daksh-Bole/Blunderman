import type { AnalyzedGame } from './analysis.js';
import { winPercent } from './eval.js';
import { positionKey } from './game.js';
import { round } from './stats.js';

export interface Puzzle {
  id: string;
  gameId: string;
  url: string | null;
  ply: number;
  moveNumber: number;
  /** Position to solve; the player is to move. */
  fen: string;
  solutionUci: string;
  solutionSan: string;
  /** What the player actually played here. */
  playedSan: string;
  winBefore: number;
  winAfterPlayed: number;
  theme: 'blunder' | 'missed-chance';
}

export interface PuzzleOptions {
  max?: number;
  /** Skip positions that were already lost: the player needs something to play for. */
  minWinBefore?: number;
  minWinLoss?: number;
}

/**
 * Personal puzzles: positions from the player's own games where they went wrong,
 * with the engine's best move as the solution.
 */
export function extractPuzzles(games: AnalyzedGame[], options: PuzzleOptions = {}): Puzzle[] {
  const { max = 30, minWinBefore = 40, minWinLoss = 20 } = options;
  const seen = new Set<string>();
  const puzzles: (Puzzle & { weight: number })[] = [];

  for (const game of games) {
    game.moves.forEach((move, index) => {
      if (move.color !== game.playerColor) return;
      if (!move.bestUci || !move.bestSan || move.bestUci === move.uci) return;
      if (move.winBefore < minWinBefore || move.winLoss < minWinLoss) return;
      const key = positionKey(move.fenBefore);
      if (seen.has(key)) return;
      seen.add(key);

      const previous = index > 0 ? game.moves[index - 1] : undefined;
      const gainedFromOpponent = previous ? move.winBefore - winPercent(previous.evalBefore, game.playerColor) : 0;
      puzzles.push({
        id: `${game.id}:${move.ply}`,
        gameId: game.id,
        url: game.url ?? null,
        ply: move.ply,
        moveNumber: move.moveNumber,
        fen: move.fenBefore,
        solutionUci: move.bestUci,
        solutionSan: move.bestSan,
        playedSan: move.san,
        winBefore: round(move.winBefore),
        winAfterPlayed: round(move.winAfter),
        theme: gainedFromOpponent >= 15 ? 'missed-chance' : 'blunder',
        weight: move.winLoss,
      });
    });
  }

  return puzzles
    .sort((a, b) => b.weight - a.weight)
    .slice(0, max)
    .map(({ weight: _weight, ...puzzle }) => puzzle);
}
