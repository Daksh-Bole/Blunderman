/**
 * Generates sample games for the demo report and for tests: Stockfish plays both
 * sides from a small opening book, with simulated blitz clocks and errors mixed in.
 *
 * The sample player is given deliberate weaknesses (a shaky Caro-Kann, worse
 * endgames, panic in time trouble) so the report has real patterns to find.
 * These games are synthetic and are labelled that way wherever they appear.
 *
 *   npm run sample:generate -w @blunderman/server -- --games 60 --out sample/sample-games.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Chess } from 'chess.js';
import { UciEngine, nonPawnMaterial, type Color, type GameResult, type ImportedGame } from '@blunderman/core';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');
const GAMES = Number(args.get('games') ?? 60);
const OUT = args.get('out') ?? 'sample/sample-games.json';
const SEED = Number(args.get('seed') ?? 1858);
const NODES = Number(args.get('nodes') ?? 4000);
const PLAYER = args.get('player') ?? 'sample';
const STOCKFISH = process.env.STOCKFISH_PATH ?? '/usr/games/stockfish';

/** Small seeded PRNG, so the same seed always produces the same games. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = mulberry32(SEED);
const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)]!;

interface BookLine {
  name: string;
  eco: string;
  moves: string[];
  playerColor: Color;
  weight: number;
  /** The sample player misplays these positions more often. */
  weak?: boolean;
}

const BOOK: BookLine[] = [
  { name: 'Italian Game: Giuoco Piano', eco: 'C53', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6'], playerColor: 'w', weight: 3 },
  { name: 'Ruy Lopez: Morphy Defense', eco: 'C78', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'], playerColor: 'w', weight: 2 },
  { name: "Queen's Pawn Game: London System", eco: 'D02', moves: ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4', 'e6', 'e3', 'c5'], playerColor: 'w', weight: 2 },
  { name: 'Caro-Kann Defense: Advance Variation', eco: 'B12', moves: ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6'], playerColor: 'b', weight: 3, weak: true },
  { name: 'Sicilian Defense: Najdorf Variation', eco: 'B90', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'], playerColor: 'b', weight: 2 },
  { name: "Queen's Gambit Declined: Exchange Variation", eco: 'D35', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'cxd5', 'exd5'], playerColor: 'b', weight: 2 },
];

const OPPONENTS = Array.from({ length: 40 }, (_, i) => ({
  name: `opponent_${String(i + 1).padStart(2, '0')}`,
  rating: Math.round(1500 + gaussian() * 120),
}));

function chooseLine(): BookLine {
  const total = BOOK.reduce((sum, line) => sum + line.weight, 0);
  let roll = random() * total;
  for (const line of BOOK) {
    roll -= line.weight;
    if (roll <= 0) return line;
  }
  return BOOK[0]!;
}

const formatClock = (ms: number) => {
  const total = Math.max(0, ms) / 1000;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = (total % 60).toFixed(1).padStart(4, '0');
  return `${h}:${String(m).padStart(2, '0')}:${s}`;
};

async function playGame(engine: UciEngine, index: number): Promise<ImportedGame> {
  const line = chooseLine();
  const opponent = pick(OPPONENTS);
  const playerColor = line.playerColor;
  const chess = new Chess();
  const clocks: Record<Color, number> = { w: 180_000, b: 180_000 };
  const increment = 2_000;
  const sans: { san: string; clock: number }[] = [];
  const lowEvalStreak: Record<Color, number> = { w: 0, b: 0 };
  let result: GameResult | null = null;
  let termination = 'Normal';

  await engine.newGame();
  for (let ply = 0; ply < 200 && !result; ply++) {
    const mover = chess.turn() as Color;
    const isPlayer = mover === playerColor;
    const inBook = ply < line.moves.length;

    // Think time: quick in the book, lognormal afterwards; the sample player is the slower thinker.
    let think = inBook ? 600 + random() * 1500 : Math.exp(Math.log(isPlayer ? 3900 : 3300) + 0.75 * gaussian());
    if (clocks[mover] < 30_000) think = Math.min(think, clocks[mover] * 0.12 + 400);
    clocks[mover] -= think;
    if (clocks[mover] <= 0) {
      clocks[mover] = 0;
      const opponentCanMate = new Chess(chess.fen()).board().flat().some((sq) => sq && sq.color !== mover && sq.type !== 'k');
      result = opponentCanMate ? (mover === 'w' ? '0-1' : '1-0') : '1/2-1/2';
      termination = 'Time forfeit';
      break;
    }

    let san: string;
    if (inBook) {
      san = line.moves[ply]!;
    } else {
      const search = await engine.analyse(chess.fen(), { nodes: NODES });
      const moverCp = search.evaluation.mate !== null
        ? (search.evaluation.mate > 0 ? 10_000 : -10_000) * (mover === 'w' ? 1 : -1)
        : (search.evaluation.cp ?? 0) * (mover === 'w' ? 1 : -1);
      lowEvalStreak[mover] = moverCp <= -700 ? lowEvalStreak[mover] + 1 : 0;
      if (ply > 30 && lowEvalStreak[mover] >= 2) {
        result = mover === 'w' ? '0-1' : '1-0';
        termination = 'Normal';
        break;
      }

      // Outside its weak spots the sample player is a little steadier than its opponents.
      let errorRate = isPlayer ? 0.022 : 0.04;
      if (isPlayer && line.weak) errorRate *= 3;
      if (isPlayer && nonPawnMaterial(chess.fen()) <= 26) errorRate *= 2.4;
      const secondsLeft = clocks[mover] / 1000;
      if (secondsLeft < 15) errorRate += isPlayer ? 0.22 : 0.07;
      else if (secondsLeft < 40) errorRate += isPlayer ? 0.05 : 0.02;

      const legal = chess.moves();
      if (random() < errorRate && legal.length > 1) {
        // Half the errors are a weak engine's idea (plausible but inaccurate), half are a random legal move.
        if (random() < 0.5) {
          const shallow = await engine.analyse(chess.fen(), { nodes: 40 });
          san = shallow.bestUci ? chess.move({ from: shallow.bestUci.slice(0, 2), to: shallow.bestUci.slice(2, 4), promotion: shallow.bestUci[4] }).san : pick(legal);
          chess.undo();
        } else {
          san = pick(legal);
        }
      } else {
        const best = search.bestUci!;
        san = chess.move({ from: best.slice(0, 2), to: best.slice(2, 4), promotion: best[4] }).san;
        chess.undo();
      }
    }

    chess.move(san);
    clocks[mover] += increment;
    sans.push({ san, clock: clocks[mover] });

    if (chess.isCheckmate()) result = mover === 'w' ? '1-0' : '0-1';
    else if (chess.isDraw()) result = '1/2-1/2';
  }
  if (!result) result = '1/2-1/2';

  const playedAt = new Date(Date.UTC(2026, 9, 15) + index * 21.6 * 3600 * 1000 + Math.floor(random() * 3 * 3600 * 1000));
  const white = playerColor === 'w' ? { name: PLAYER, rating: 1520 } : opponent;
  const black = playerColor === 'b' ? { name: PLAYER, rating: 1520 } : opponent;
  const date = playedAt.toISOString().slice(0, 10).replace(/-/g, '.');
  const headers = [
    ['Event', 'Blunderman sample game (synthetic)'],
    ['Site', 'Blunderman'],
    ['Date', date],
    ['White', white.name],
    ['Black', black.name],
    ['Result', result],
    ['WhiteElo', String(white.rating)],
    ['BlackElo', String(black.rating)],
    ['TimeControl', '180+2'],
    ['ECO', line.eco],
    ['Opening', line.name],
    ['Termination', termination],
  ];
  const movetext = sans
    .map(({ san, clock }, i) => {
      const number = Math.floor(i / 2) + 1;
      const prefix = i % 2 === 0 ? `${number}. ` : `${number}... `;
      return `${prefix}${san} { [%clk ${formatClock(clock)}] }`;
    })
    .join(' ');
  const pgn = `${headers.map(([k, v]) => `[${k} "${v}"]`).join('\n')}\n\n${movetext} ${result}\n`;

  return {
    source: 'demo',
    sourceId: `sample-${SEED}-${index + 1}`,
    url: null,
    playedAt: playedAt.toISOString(),
    rated: true,
    speed: 'blitz',
    timeControl: { initial: 180, increment: 2 },
    white,
    black,
    result,
    eco: line.eco,
    openingName: line.name,
    pgn,
  };
}

const engine = await UciEngine.start({ path: STOCKFISH, hashMb: 32 });
const games: ImportedGame[] = [];
const started = Date.now();
for (let i = 0; i < GAMES; i++) {
  games.push(await playGame(engine, i));
  if ((i + 1) % 10 === 0) console.log(`${i + 1}/${GAMES} games (${((Date.now() - started) / 1000).toFixed(0)} s)`);
}
await engine.quit();
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(games, null, 1)}\n`);
const score = games.reduce((sum, g) => {
  const color = g.white.name === PLAYER ? 'w' : 'b';
  return sum + (g.result === '1/2-1/2' ? 0.5 : (g.result === '1-0') === (color === 'w') ? 1 : 0);
}, 0);
console.log(`Wrote ${games.length} games to ${OUT}; the sample player scored ${score}/${games.length}.`);
