import {
  centipawnsForWinPercent,
  classifyMove,
  moveAccuracy,
  type AnalyzedGame,
  type AnalyzedMove,
  type Color,
  type GameResult,
  type Phase,
} from '../src/index.js';

/** Morphy's Opera Game (Paris, 1858), with made-up clock comments on the first moves for parser tests. */
export const OPERA_GAME = `[Event "Paris"]
[Site "Paris FRA"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]
[ECO "C41"]
[Opening "Philidor Defense"]
[TimeControl "300+3"]

1. e4 { [%clk 0:05:02] } 1... e5 { [%clk 0:05:01.5] } 2. Nf3 { [%clk 0:04:58] [%eval 0.35] } 2... d6 { [%clk 0:04:40] }
3. d4 Bg4?! 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5
10. Nxb5! cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6
15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

export const MATE_IN_ONE_WHITE = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
export const MATE_IN_ONE_BLACK = '3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1';
export const BLACK_CHECKMATED = '3R2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1';

const evalForWhiteWin = (whiteWin: number) => ({ cp: Math.round(centipawnsForWinPercent(whiteWin)), mate: null });

export interface CurveGameOptions {
  id: string;
  playerColor: Color;
  result: GameResult;
  /** The player's win chance at every position, starting position first. */
  curve: number[];
  openingName?: string;
  timeLeftMs?: (ply: number) => number | null;
  phase?: (ply: number) => Phase;
  playedAt?: string;
}

/**
 * Builds an analysed game straight from a win-chance curve, so report logic can
 * be tested on exact, known situations without running an engine.
 */
export function gameFromCurve(options: CurveGameOptions): AnalyzedGame {
  const { id, playerColor, curve } = options;
  const moves: AnalyzedMove[] = [];
  for (let i = 0; i < curve.length - 1; i++) {
    const ply = i + 1;
    const color: Color = i % 2 === 0 ? 'w' : 'b';
    const toWhite = (playerWin: number) => (playerColor === 'w' ? playerWin : 100 - playerWin);
    const toMover = (playerWin: number) => (color === playerColor ? playerWin : 100 - playerWin);
    const winBefore = toMover(curve[i]!);
    const winAfter = toMover(curve[i + 1]!);
    const winLoss = Math.max(0, winBefore - winAfter);
    moves.push({
      ply,
      moveNumber: Math.floor(i / 2) + 1,
      color,
      san: `m${ply}`,
      uci: `a${ply}`,
      fenBefore: `fen-${id}-${ply} ${color} - -`,
      fenAfter: `fen-${id}-${ply + 1} ${color === 'w' ? 'b' : 'w'} - -`,
      clockMs: null,
      timeLeftBeforeMs: options.timeLeftMs?.(ply) ?? null,
      evalBefore: evalForWhiteWin(toWhite(curve[i]!)),
      evalAfter: evalForWhiteWin(toWhite(curve[i + 1]!)),
      bestUci: 'best',
      bestSan: 'Best',
      winBefore,
      winAfter,
      winLoss,
      accuracy: moveAccuracy(winBefore, winAfter),
      label: classifyMove(winLoss, false),
      phase: options.phase?.(ply) ?? 'middlegame',
    });
  }
  return {
    id,
    url: `https://example.test/${id}`,
    playedAt: options.playedAt ?? '2026-12-01T10:00:00.000Z',
    playerColor,
    result: options.result,
    openingName: options.openingName ?? 'Italian Game: Giuoco Piano',
    moves,
  };
}

/** A flat curve of the given length at one win chance. */
export const flat = (length: number, value = 50) => Array.from({ length }, () => value);
