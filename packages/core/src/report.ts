import { accuracyFromMoves, type AnalyzedGame, type AnalyzedMove } from './analysis.js';
import { winPercent, type Color } from './eval.js';
import { scoreFor } from './game.js';
import { openingFamily } from './openings.js';
import type { Phase } from './phases.js';
import { mean, round, wilsonInterval, type Interval } from './stats.js';

export interface ReportOptions {
  /** Openings with fewer games than this are listed but never flagged. */
  minGamesPerOpening?: number;
  /** A position counts as winning at or above this win chance. */
  winningThreshold?: number;
  /** A position counts as lost at or below this win chance. */
  losingThreshold?: number;
  /** Win-chance swing that makes a missed chance: the opponent gave this much and you gave it back. */
  missedChanceSwing?: number;
  /** Example positions kept per section. */
  maxExamples?: number;
  /** Clock for `generatedAt`, injectable for tests. */
  now?: () => Date;
}

const DEFAULTS = {
  minGamesPerOpening: 6,
  winningThreshold: 85,
  losingThreshold: 15,
  missedChanceSwing: 15,
  maxExamples: 6,
  now: () => new Date(),
} satisfies Required<ReportOptions>;

/** A specific position worth showing the player. */
export interface Moment {
  gameId: string;
  url: string | null;
  ply: number;
  moveNumber: number;
  color: Color;
  fen: string;
  played: string;
  playedUci: string;
  best: string | null;
  bestUci: string | null;
  winBefore: number;
  winAfter: number;
  winLoss: number;
  timeLeftMs: number | null;
  opening: string | null;
}

export interface ColorSummary {
  games: number;
  score: number | null;
  accuracy: number | null;
}

export interface OverallSummary {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  score: number | null;
  scoreInterval: Interval | null;
  accuracy: number | null;
  blundersPerGame: number | null;
  mistakesPerGame: number | null;
  inaccuraciesPerGame: number | null;
  byColor: Record<Color, ColorSummary>;
}

export type OpeningVerdict = 'weak' | 'strong' | 'neutral' | 'too-few';

export interface OpeningStat {
  family: string;
  color: Color;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  score: number;
  interval: Interval;
  accuracy: number | null;
  verdict: OpeningVerdict;
  gameIds: string[];
}

export type TimeBucketId = 'over60' | '30to60' | '10to30' | 'under10';

export interface TimeBucketStat {
  id: TimeBucketId;
  label: string;
  minSeconds: number;
  maxSeconds: number | null;
  moves: number;
  blunders: number;
  mistakes: number;
  blunderRate: number | null;
  interval: Interval | null;
  accuracy: number | null;
}

export interface TimeTroubleSection {
  movesWithClock: number;
  buckets: TimeBucketStat[];
  /** Blunder rate in the worst low-clock bucket divided by the rate with over a minute left. */
  worstRatio: number | null;
  examples: Moment[];
}

export interface PhaseStat {
  phase: Phase;
  moves: number;
  accuracy: number | null;
  blunders: number;
  mistakes: number;
  blundersPer100: number | null;
}

export interface PhaseSection {
  phases: PhaseStat[];
  weakest: Phase | null;
  /** What singled the weakest phase out: its blunder rate, or (with few blunders) its accuracy. */
  basis: 'blunders' | 'accuracy' | null;
  examples: Moment[];
}

export interface ConversionSection {
  opportunities: number;
  converted: number;
  drawn: number;
  lost: number;
  rate: number | null;
  interval: Interval | null;
  examples: Moment[];
}

export interface DefenceSection {
  lostPositions: number;
  saved: number;
  rate: number | null;
  interval: Interval | null;
}

export interface MissedChanceSection {
  count: number;
  perGame: number | null;
  examples: Moment[];
}

export type HeadlineSection = 'openings' | 'time' | 'phases' | 'conversion' | 'missedChances';

export interface Headline {
  id: string;
  section: HeadlineSection;
  severity: number;
  title: string;
  detail: string;
}

export interface WeaknessReport {
  version: 1;
  generatedAt: string;
  sample: { games: number; moves: number; from: string | null; to: string | null };
  overall: OverallSummary;
  headlines: Headline[];
  openings: OpeningStat[];
  timeTrouble: TimeTroubleSection;
  phases: PhaseSection;
  conversion: ConversionSection;
  defence: DefenceSection;
  missedChances: MissedChanceSection;
}

const TIME_BUCKETS: { id: TimeBucketId; label: string; minSeconds: number; maxSeconds: number | null }[] = [
  { id: 'over60', label: 'Over 60 s', minSeconds: 60, maxSeconds: null },
  { id: '30to60', label: '30 to 60 s', minSeconds: 30, maxSeconds: 60 },
  { id: '10to30', label: '10 to 30 s', minSeconds: 10, maxSeconds: 30 },
  { id: 'under10', label: 'Under 10 s', minSeconds: 0, maxSeconds: 10 },
];

const PHASES: Phase[] = ['opening', 'middlegame', 'endgame'];

/** Losing, worse, equal, better, winning: the verdict a player would give a position. */
function verdictOf(winChance: number): number {
  if (winChance < 30) return 0;
  if (winChance < 45) return 1;
  if (winChance <= 55) return 2;
  if (winChance <= 70) return 3;
  return 4;
}

const pct = (fraction: number) => `${Math.round(fraction * 100)}%`;
const pct1 = (fraction: number) => `${round(fraction * 100, 1)}%`;
const colorName = (color: Color) => (color === 'w' ? 'White' : 'Black');

function toMoment(game: AnalyzedGame, move: AnalyzedMove): Moment {
  return {
    gameId: game.id,
    url: game.url ?? null,
    ply: move.ply,
    moveNumber: move.moveNumber,
    color: move.color,
    fen: move.fenBefore,
    played: move.san,
    playedUci: move.uci,
    best: move.bestSan,
    bestUci: move.bestUci,
    winBefore: round(move.winBefore),
    winAfter: round(move.winAfter),
    winLoss: round(move.winLoss),
    timeLeftMs: move.timeLeftBeforeMs,
    opening: game.openingName ?? null,
  };
}

function topMoments(entries: { game: AnalyzedGame; move: AnalyzedMove }[], limit: number): Moment[] {
  return [...entries]
    .sort((a, b) => b.move.winLoss - a.move.winLoss)
    .slice(0, limit)
    .map(({ game, move }) => toMoment(game, move));
}

function playerAccuracy(game: AnalyzedGame): number | null {
  if (game.accuracy !== undefined && game.accuracy !== null) return game.accuracy;
  return accuracyFromMoves(game.moves)[game.playerColor];
}

/** The player's win chance at every position of the game, starting position first. */
function playerWinCurve(game: AnalyzedGame): number[] {
  const first = game.moves[0];
  if (!first) return [];
  return [
    winPercent(first.evalBefore, game.playerColor),
    ...game.moves.map((move) => winPercent(move.evalAfter, game.playerColor)),
  ];
}

export function buildReport(games: AnalyzedGame[], options: ReportOptions = {}): WeaknessReport {
  const opts = { ...DEFAULTS, ...options };
  const finished = games.filter((g) => g.moves.length > 0 && scoreFor(g.result, g.playerColor) !== null);
  const score = (g: AnalyzedGame) => scoreFor(g.result, g.playerColor)!;
  const ownMoves = (g: AnalyzedGame) => g.moves.filter((m) => m.color === g.playerColor);
  const allOwnMoves = finished.flatMap((game) => ownMoves(game).map((move) => ({ game, move })));

  // Overall
  const wins = finished.filter((g) => score(g) === 1).length;
  const draws = finished.filter((g) => score(g) === 0.5).length;
  const losses = finished.length - wins - draws;
  const totalScore = wins + draws / 2;
  const overallScore = finished.length > 0 ? totalScore / finished.length : null;
  const countLabel = (label: AnalyzedMove['label']) => allOwnMoves.filter(({ move }) => move.label === label).length;
  const perGame = (count: number) => (finished.length > 0 ? round(count / finished.length, 2) : null);
  const accuracies = new Map(finished.map((g) => [g.id, playerAccuracy(g)]));
  const meanAccuracy = (list: AnalyzedGame[]) => {
    const values = list.map((g) => accuracies.get(g.id)).filter((v): v is number => typeof v === 'number');
    const m = mean(values);
    return m === null ? null : round(m);
  };
  const byColor = (color: Color): ColorSummary => {
    const list = finished.filter((g) => g.playerColor === color);
    return {
      games: list.length,
      score: list.length > 0 ? round(list.reduce((s, g) => s + score(g), 0) / list.length, 3) : null,
      accuracy: meanAccuracy(list),
    };
  };
  const overall: OverallSummary = {
    games: finished.length,
    wins,
    draws,
    losses,
    score: overallScore === null ? null : round(overallScore, 3),
    scoreInterval: finished.length > 0 ? wilsonInterval(totalScore, finished.length) : null,
    accuracy: meanAccuracy(finished),
    blundersPerGame: perGame(countLabel('blunder')),
    mistakesPerGame: perGame(countLabel('mistake')),
    inaccuraciesPerGame: perGame(countLabel('inaccuracy')),
    byColor: { w: byColor('w'), b: byColor('b') },
  };

  // Openings
  const groups = new Map<string, { family: string; color: Color; games: AnalyzedGame[] }>();
  for (const game of finished) {
    const family = openingFamily(game.openingName);
    const key = `${game.playerColor}|${family}`;
    const group = groups.get(key) ?? { family, color: game.playerColor, games: [] };
    group.games.push(game);
    groups.set(key, group);
  }
  const verdictRank: Record<OpeningVerdict, number> = { weak: 0, neutral: 1, strong: 1, 'too-few': 2 };
  const openings: OpeningStat[] = [...groups.values()]
    .map(({ family, color, games: list }) => {
      const w = list.filter((g) => score(g) === 1).length;
      const d = list.filter((g) => score(g) === 0.5).length;
      const points = w + d / 2;
      const interval = wilsonInterval(points, list.length);
      let verdict: OpeningVerdict = 'neutral';
      if (list.length < opts.minGamesPerOpening || overallScore === null) verdict = 'too-few';
      else if (interval.high < overallScore) verdict = 'weak';
      else if (interval.low > overallScore) verdict = 'strong';
      return {
        family,
        color,
        games: list.length,
        wins: w,
        draws: d,
        losses: list.length - w - d,
        score: round(points / list.length, 3),
        interval,
        accuracy: meanAccuracy(list),
        verdict,
        gameIds: list.slice(0, 50).map((g) => g.id),
      };
    })
    .sort((a, b) => {
      const rank = verdictRank[a.verdict] - verdictRank[b.verdict];
      if (rank !== 0) return rank;
      if (a.verdict === 'weak' && overallScore !== null) {
        return (overallScore - b.score) * b.games - (overallScore - a.score) * a.games;
      }
      return b.games - a.games;
    });

  // Time trouble
  const timed = allOwnMoves.filter(({ move }) => move.timeLeftBeforeMs !== null);
  const buckets: TimeBucketStat[] = TIME_BUCKETS.map((bucket) => {
    const inBucket = timed.filter(({ move }) => {
      const seconds = move.timeLeftBeforeMs! / 1000;
      return seconds >= bucket.minSeconds && (bucket.maxSeconds === null || seconds < bucket.maxSeconds);
    });
    const blunders = inBucket.filter(({ move }) => move.label === 'blunder').length;
    const accuracy = mean(inBucket.map(({ move }) => move.accuracy));
    return {
      ...bucket,
      moves: inBucket.length,
      blunders,
      mistakes: inBucket.filter(({ move }) => move.label === 'mistake').length,
      blunderRate: inBucket.length > 0 ? round(blunders / inBucket.length, 4) : null,
      interval: inBucket.length > 0 ? wilsonInterval(blunders, inBucket.length) : null,
      accuracy: accuracy === null ? null : round(accuracy),
    };
  });
  const relaxed = buckets[0]!;
  let worstRatio: number | null = null;
  let worstBucket: TimeBucketStat | null = null;
  for (const bucket of buckets.slice(2)) {
    if (bucket.moves < 20 || relaxed.moves < 50 || bucket.blunderRate === null || relaxed.blunderRate === null) continue;
    const ratio = bucket.blunderRate / Math.max(relaxed.blunderRate, 0.002);
    if (worstRatio === null || ratio > worstRatio) {
      worstRatio = round(ratio, 2);
      worstBucket = bucket;
    }
  }
  const lowClockBlunders = timed.filter(
    ({ move }) => move.label === 'blunder' && move.timeLeftBeforeMs! < 30_000,
  );
  const timeTrouble: TimeTroubleSection = {
    movesWithClock: timed.length,
    buckets,
    worstRatio,
    examples: topMoments(lowClockBlunders, opts.maxExamples),
  };

  // Phases
  const phaseStats: PhaseStat[] = PHASES.map((phase) => {
    const list = allOwnMoves.filter(({ move }) => move.phase === phase);
    const blunders = list.filter(({ move }) => move.label === 'blunder').length;
    const accuracy = mean(list.map(({ move }) => move.accuracy));
    return {
      phase,
      moves: list.length,
      accuracy: accuracy === null ? null : round(accuracy),
      blunders,
      mistakes: list.filter(({ move }) => move.label === 'mistake').length,
      blundersPer100: list.length > 0 ? round((blunders / list.length) * 100, 2) : null,
    };
  });
  // Average accuracy hides rare disasters, so when there are enough blunders to compare,
  // the phase with the highest blunder rate is the weakest; otherwise the least accurate one.
  const rankedPhases = phaseStats.filter((p) => p.moves >= 40 && p.accuracy !== null);
  const totalPhaseBlunders = rankedPhases.reduce((sum, p) => sum + p.blunders, 0);
  const phaseBasis: PhaseSection['basis'] =
    rankedPhases.length < 2 ? null : totalPhaseBlunders >= 8 ? 'blunders' : 'accuracy';
  const weakestPhase =
    phaseBasis === 'blunders'
      ? [...rankedPhases].sort((a, b) => b.blundersPer100! - a.blundersPer100!)[0]!
      : phaseBasis === 'accuracy'
        ? [...rankedPhases].sort((a, b) => a.accuracy! - b.accuracy!)[0]!
        : null;
  const phases: PhaseSection = {
    phases: phaseStats,
    weakest: weakestPhase?.phase ?? null,
    basis: phaseBasis,
    examples: weakestPhase
      ? topMoments(
          allOwnMoves.filter(({ move }) => move.phase === weakestPhase.phase && move.label === 'blunder'),
          opts.maxExamples,
        )
      : [],
  };

  // Conversion and defence
  let opportunities = 0;
  let converted = 0;
  let drawnFromWinning = 0;
  const conversionFailures: { game: AnalyzedGame; move: AnalyzedMove }[] = [];
  let lostPositions = 0;
  let saved = 0;
  for (const game of finished) {
    const curve = playerWinCurve(game);
    const firstWinning = curve.findIndex((w) => w >= opts.winningThreshold);
    if (firstWinning >= 0) {
      opportunities++;
      const s = score(game);
      if (s === 1) converted++;
      else {
        if (s === 0.5) drawnFromWinning++;
        const after = game.moves.slice(firstWinning).filter((m) => m.color === game.playerColor);
        const worst = after.sort((a, b) => b.winLoss - a.winLoss)[0];
        if (worst && worst.winLoss > 0) conversionFailures.push({ game, move: worst });
      }
    }
    if (curve.some((w) => w <= opts.losingThreshold)) {
      lostPositions++;
      if (score(game) >= 0.5) saved++;
    }
  }
  const conversion: ConversionSection = {
    opportunities,
    converted,
    drawn: drawnFromWinning,
    lost: opportunities - converted - drawnFromWinning,
    rate: opportunities > 0 ? round(converted / opportunities, 3) : null,
    interval: opportunities > 0 ? wilsonInterval(converted, opportunities) : null,
    examples: topMoments(conversionFailures, opts.maxExamples),
  };
  const defence: DefenceSection = {
    lostPositions,
    saved,
    rate: lostPositions > 0 ? round(saved / lostPositions, 3) : null,
    interval: lostPositions > 0 ? wilsonInterval(saved, lostPositions) : null,
  };

  // Missed chances: the opponent's move changed the verdict in your favour (say, from equal to
  // winning) and your reply changed it straight back. Swings inside one verdict don't count.
  const missed: { game: AnalyzedGame; move: AnalyzedMove }[] = [];
  for (const game of finished) {
    game.moves.forEach((move, index) => {
      if (move.color !== game.playerColor || index === 0) return;
      const previous = game.moves[index - 1]!;
      const beforeOpponent = winPercent(previous.evalBefore, game.playerColor);
      const gained = move.winBefore - beforeOpponent;
      const givenBack = move.winBefore - move.winAfter;
      if (gained < opts.missedChanceSwing || givenBack < opts.missedChanceSwing) return;
      const verdictBefore = verdictOf(beforeOpponent);
      if (verdictOf(move.winBefore) > verdictBefore && verdictOf(move.winAfter) <= verdictBefore) missed.push({ game, move });
    });
  }
  const missedChances: MissedChanceSection = {
    count: missed.length,
    perGame: perGame(missed.length),
    examples: topMoments(missed, opts.maxExamples),
  };

  const headlines = buildHeadlines({ overall, openings, timeTrouble, worstBucket, phases, conversion, missedChances });

  const dates = finished
    .map((g) => g.playedAt)
    .filter((d): d is string => typeof d === 'string')
    .sort();

  return {
    version: 1,
    generatedAt: opts.now().toISOString(),
    sample: {
      games: finished.length,
      moves: allOwnMoves.length,
      from: dates[0] ?? null,
      to: dates.at(-1) ?? null,
    },
    overall,
    headlines,
    openings,
    timeTrouble,
    phases,
    conversion,
    defence,
    missedChances,
  };
}

function buildHeadlines(input: {
  overall: OverallSummary;
  openings: OpeningStat[];
  timeTrouble: TimeTroubleSection;
  worstBucket: TimeBucketStat | null;
  phases: PhaseSection;
  conversion: ConversionSection;
  missedChances: MissedChanceSection;
}): Headline[] {
  const { overall, openings, timeTrouble, worstBucket, phases, conversion, missedChances } = input;
  const headlines: Headline[] = [];

  if (overall.score !== null) {
    for (const opening of openings.filter((o) => o.verdict === 'weak').slice(0, 2)) {
      const gap = overall.score - opening.score;
      headlines.push({
        id: `opening:${opening.color}:${opening.family}`,
        section: 'openings',
        severity: round(gap * 10 * Math.sqrt(opening.games), 2),
        title: `The ${opening.family} as ${colorName(opening.color)} is costing you points`,
        detail: `You score ${pct(opening.score)} in ${opening.games} games with it, against ${pct(overall.score)} overall.`,
      });
    }
  }

  const relaxed = timeTrouble.buckets[0];
  if (worstBucket && relaxed && timeTrouble.worstRatio !== null && timeTrouble.worstRatio >= 2) {
    headlines.push({
      id: `time:${worstBucket.id}`,
      section: 'time',
      severity: round(Math.min(12, timeTrouble.worstRatio * 2), 2),
      title: 'Your blunder rate jumps when the clock runs low',
      detail: `With ${worstBucket.label.toLowerCase()} left you blunder ${pct1(worstBucket.blunderRate!)} of moves, ${round(timeTrouble.worstRatio, 1)} times your rate with over a minute (${pct1(relaxed.blunderRate!)}).`,
    });
  }

  if (phases.weakest) {
    const ranked = phases.phases.filter((p) => p.moves >= 40 && p.accuracy !== null);
    const weakest = ranked.find((p) => p.phase === phases.weakest)!;
    const title = `The ${weakest.phase} is your weakest phase`;
    if (phases.basis === 'blunders') {
      // Openings are partly memorised, so a later phase is compared with the other later phase.
      const others = ranked.filter((p) => p.phase !== weakest.phase && (weakest.phase === 'opening' || p.phase !== 'opening'));
      const comparison = [...others].sort((a, b) => a.blundersPer100! - b.blundersPer100!)[0];
      const ratio = comparison ? weakest.blundersPer100! / Math.max(comparison.blundersPer100!, 0.05) : 0;
      if (comparison && ratio >= 1.5 && weakest.blunders >= 5) {
        headlines.push({
          id: `phase:${weakest.phase}`,
          section: 'phases',
          severity: round(Math.min(10, ratio * 2.5), 2),
          title,
          detail: `You blunder ${weakest.blundersPer100} times per 100 moves in the ${weakest.phase}, against ${comparison.blundersPer100} in the ${comparison.phase}.`,
        });
      }
    } else {
      const best = [...ranked].sort((a, b) => b.accuracy! - a.accuracy!)[0]!;
      const gap = best.accuracy! - weakest.accuracy!;
      if (gap >= 4) {
        headlines.push({
          id: `phase:${weakest.phase}`,
          section: 'phases',
          severity: round(gap / 2, 2),
          title,
          detail: `Your accuracy is ${weakest.accuracy}% in the ${weakest.phase}, against ${best.accuracy}% in the ${best.phase}.`,
        });
      }
    }
  }

  if (conversion.opportunities >= 4 && conversion.rate !== null && conversion.rate < 0.8) {
    headlines.push({
      id: 'conversion',
      section: 'conversion',
      severity: round((0.85 - conversion.rate) * conversion.opportunities, 2),
      title: 'You let winning positions slip',
      detail: `You won ${conversion.converted} of the ${conversion.opportunities} games where you reached a winning position (85%+ win chance).`,
    });
  }

  if (missedChances.perGame !== null && missedChances.perGame >= 0.3) {
    headlines.push({
      id: 'missed-chances',
      section: 'missedChances',
      severity: round(missedChances.perGame * 5, 2),
      title: "You don't punish your opponents' mistakes",
      detail: `About ${round(missedChances.perGame, 1)} times per game your opponent erred and your reply handed the advantage back.`,
    });
  }

  return headlines.sort((a, b) => b.severity - a.severity).slice(0, 5);
}
