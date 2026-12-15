'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, type GameSummary, type Platform, type Puzzle, type ReportPlatform, type ReportResponse } from '@/lib/api';
import { DEMO_MODE } from '@/lib/demo';
import { formatDate, percent, platformName, resultFor, sideName } from '@/lib/format';
import { loadLocalReport } from '@/lib/local/store';
import { ClockChart, PhaseChart, ScoreBar } from './charts';
import { ImportForm } from './ImportForm';
import { JobProgress } from './JobProgress';
import { LocalAnalysis } from './LocalAnalysis';
import { MomentList } from './MomentList';
import { PuzzleTrainer } from './PuzzleTrainer';
import styles from './ReportView.module.css';

interface ReportViewProps {
  platform: ReportPlatform;
  username: string;
  jobId: string | null;
  /** Online demo only: start analysing in the browser at once (the person just used the import form). */
  analyse?: boolean;
}

type State =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: ReportResponse; games: GameSummary[]; puzzles: Puzzle[]; local: boolean };

/** In the online demo, reports for real players are analysed in, and kept by, the browser. */
const analysedInBrowser = (platform: ReportPlatform): platform is Platform => DEMO_MODE && platform !== 'demo';

/** The sample report is static (public/demo); every other report comes from the API. */
function reportSources(platform: ReportPlatform, username: string) {
  if (platform === 'demo') return { report: '/demo/report.json', games: '/demo/games.json', puzzles: '/demo/puzzles.json' };
  const base = `/api/players/${platform}/${encodeURIComponent(username)}`;
  return { report: `${base}/report`, games: `${base}/games?limit=200`, puzzles: `${base}/puzzles` };
}

const SECTION_FOR: Record<string, string> = {
  openings: '#openings',
  time: '#clock',
  phases: '#phases',
  conversion: '#winning-positions',
  missedChances: '#missed-chances',
};

export function ReportView({ platform, username, jobId: initialJob, analyse = false }: ReportViewProps) {
  const router = useRouter();
  const [jobId, setJobId] = useState(initialJob);
  const [state, setState] = useState<State>({ status: 'loading' });

  const load = useCallback(async () => {
    try {
      if (analysedInBrowser(platform)) {
        const local = await loadLocalReport(platform, username);
        setState(local ? { status: 'ready', data: local.response, games: local.games, puzzles: local.puzzles, local: true } : { status: 'missing' });
        return;
      }
      const sources = reportSources(platform, username);
      const [data, games, puzzles] = await Promise.all([
        api<ReportResponse>(sources.report),
        api<{ games: GameSummary[] }>(sources.games),
        api<{ puzzles: Puzzle[] }>(sources.puzzles),
      ]);
      setState({ status: 'ready', data, games: games.games, puzzles: puzzles.puzzles, local: false });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) setState({ status: 'missing' });
      else setState({ status: 'error', message: (error as Error).message });
    }
  }, [platform, username]);

  const onLocalDone = useCallback(() => {
    router.replace(`/report/${platform}/${encodeURIComponent(username)}`, { scroll: false });
    void load();
  }, [load, platform, router, username]);

  useEffect(() => {
    void load();
  }, [load]);

  const onJobDone = useCallback(() => {
    setJobId(null);
    router.replace(`/report/${platform}/${encodeURIComponent(username)}`, { scroll: false });
    void load();
  }, [load, platform, router, username]);

  const canImport = !DEMO_MODE && (platform === 'lichess' || platform === 'chesscom');

  return (
    <div className={styles.report}>
      <header className={styles.header}>
        <p className={styles.source}>{platform === 'demo' ? 'Sample report on synthetic games' : `${platformName(platform)} player`}</p>
        <h1>{state.status === 'ready' ? state.data.player.displayName : username}</h1>
        {jobId && <JobProgress jobId={jobId} onDone={onJobDone} />}
      </header>

      {state.status === 'loading' && !jobId && <p>Loading the report…</p>}
      {state.status === 'error' && <p className="error-text">{state.message}</p>}
      {state.status === 'missing' && analysedInBrowser(platform) && (
        <LocalAnalysis platform={platform} username={username} autoStart={analyse} onDone={onLocalDone} />
      )}
      {state.status === 'missing' && !analysedInBrowser(platform) && !jobId && (
        <section className={styles.empty}>
          <p>No games have been analysed for {username} yet.</p>
          {canImport && <ImportForm defaultPlatform={platform as Platform} defaultUsername={username} />}
        </section>
      )}
      {state.status === 'ready' && (
        <ReportBody
          data={state.data}
          games={state.games}
          puzzles={state.puzzles}
          canImport={canImport}
          platform={platform}
          local={state.local}
          onLocalDone={onLocalDone}
        />
      )}
    </div>
  );
}

function ReportBody({
  data,
  games,
  puzzles,
  canImport,
  platform,
  local,
  onLocalDone,
}: {
  data: ReportResponse;
  games: GameSummary[];
  puzzles: Puzzle[];
  canImport: boolean;
  platform: ReportPlatform;
  local: boolean;
  onLocalDone: () => void;
}) {
  const { report, player } = data;
  const { overall } = report;
  const [refreshing, setRefreshing] = useState(false);
  const [showAllGames, setShowAllGames] = useState(false);
  const visibleGames = showAllGames ? games : games.slice(0, 20);
  const [showAllOpenings, setShowAllOpenings] = useState(false);
  // Openings come most played first; the long tail of one-game openings waits behind a button.
  const visibleOpenings = showAllOpenings
    ? report.openings
    : report.openings.filter((opening, index) => index < 12 || opening.verdict === 'weak' || opening.verdict === 'strong');

  return (
    <>
      <section className={styles.summary}>
        <p className={styles.sample}>
          {report.sample.games} games from {formatDate(report.sample.from)} to {formatDate(report.sample.to)},{' '}
          {report.sample.moves.toLocaleString('en-GB')} of your moves checked by Stockfish{local ? ' in this browser' : ''}.
        </p>
        <dl className={styles.figures}>
          <div>
            <dt>Score</dt>
            <dd>{percent(overall.score)}</dd>
          </div>
          <div>
            <dt>Accuracy</dt>
            <dd>{overall.accuracy ?? '–'}%</dd>
          </div>
          <div>
            <dt>Blunders per game</dt>
            <dd>{overall.blundersPerGame ?? '–'}</dd>
          </div>
          <div>
            <dt>Record</dt>
            <dd>
              {overall.wins}–{overall.draws}–{overall.losses}
            </dd>
          </div>
        </dl>
        {local && (
          <div className={styles.refresh}>
            {refreshing ? (
              <LocalAnalysis
                platform={platform as Platform}
                username={player.username}
                autoStart
                again
                onDone={() => {
                  setRefreshing(false);
                  onLocalDone();
                }}
                onCancel={() => setRefreshing(false)}
              />
            ) : (
              <button type="button" className="quiet" onClick={() => setRefreshing(true)}>
                Analyse again with new games
              </button>
            )}
          </div>
        )}
        {canImport && (
          <div className={styles.refresh}>
            {refreshing ? (
              <ImportForm defaultPlatform={platform as Platform} defaultUsername={player.username} submitLabel="Analyse new games" />
            ) : (
              <button type="button" className="quiet" onClick={() => setRefreshing(true)}>
                Analyse new games
              </button>
            )}
          </div>
        )}
      </section>

      <section className="block" aria-labelledby="findings">
        <h2 id="findings">What is costing you games</h2>
        {report.headlines.length === 0 ? (
          <p className="lead">
            No single weakness stands out in these games. With a small sample that is normal: analyse more games for a sharper picture.
          </p>
        ) : (
          <>
            <p className="lead">Ranked by how many points each one costs you.</p>
            <ol className={styles.findings}>
              {report.headlines.map((headline) => (
                <li key={headline.id}>
                  <h3>{headline.title}</h3>
                  <p>{headline.detail}</p>
                  <a href={SECTION_FOR[headline.section]}>See the positions</a>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>

      <section className="block" id="openings" aria-labelledby="openings-title">
        <h2 id="openings-title">Openings</h2>
        <p className="lead">
          Your score in each opening family. The blue tick is your overall score; an opening is only called out when the whole 95% range sits
          below it.
        </p>
        <div className={styles.tableWrap}>
          <table>
            <thead>
              <tr>
                <th>Opening</th>
                <th>As</th>
                <th className="num">Games</th>
                <th>Score</th>
                <th className="num">Accuracy</th>
                <th>Verdict</th>
              </tr>
            </thead>
            <tbody>
              {visibleOpenings.map((opening) => (
                <tr key={`${opening.color}-${opening.family}`} className={opening.verdict === 'weak' ? 'flagged' : undefined}>
                  <td>{opening.family}</td>
                  <td>{sideName(opening.color)}</td>
                  <td className="num">{opening.games}</td>
                  <td>
                    <span className={styles.scoreCell}>
                      <ScoreBar score={opening.score} interval={opening.interval} overall={overall.score} flagged={opening.verdict === 'weak'} />
                      {percent(opening.score)}
                    </span>
                  </td>
                  <td className="num">{opening.accuracy ?? '–'}%</td>
                  <td className={styles.verdict}>
                    {opening.verdict === 'weak'
                      ? 'Below your average'
                      : opening.verdict === 'strong'
                        ? 'Above your average'
                        : opening.verdict === 'too-few'
                          ? 'Too few games'
                          : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {visibleOpenings.length < report.openings.length && (
          <p className={styles.more}>
            <button type="button" className="quiet" onClick={() => setShowAllOpenings(true)}>
              Show all {report.openings.length} openings
            </button>
          </p>
        )}
      </section>

      <section className="block" id="clock" aria-labelledby="clock-title">
        <h2 id="clock-title">When the clock runs low</h2>
        {report.timeTrouble.movesWithClock === 0 ? (
          <p className="lead">These games have no clock times, so there is nothing to measure here.</p>
        ) : (
          <>
            <p className="lead">
              {report.timeTrouble.worstRatio !== null && report.timeTrouble.worstRatio >= 2
                ? `In time trouble you blunder ${report.timeTrouble.worstRatio.toFixed(1)} times as often as with over a minute left.`
                : 'Your blunder rate holds up reasonably well as the clock runs down.'}
            </p>
            <ClockChart buckets={report.timeTrouble.buckets} />
            <MomentList moments={report.timeTrouble.examples} idPrefix="clock" showClock />
          </>
        )}
      </section>

      <section className="block" id="phases" aria-labelledby="phases-title">
        <h2 id="phases-title">Opening, middlegame and endgame</h2>
        <p className="lead">
          {report.phases.weakest ? `Your ${report.phases.weakest} needs the most work.` : 'Not enough moves yet to compare the phases of your games.'}
        </p>
        <PhaseChart phases={report.phases.phases} weakest={report.phases.weakest} />
        <MomentList moments={report.phases.examples} idPrefix="phase" />
      </section>

      <section className="block" id="winning-positions" aria-labelledby="winning-title">
        <h2 id="winning-title">Winning positions</h2>
        <p className="lead">
          {report.conversion.opportunities === 0
            ? 'You did not reach a clearly winning position in these games.'
            : `You reached a winning position (85% or more) in ${report.conversion.opportunities} games and won ${report.conversion.converted} of them${
                report.conversion.drawn ? `, drew ${report.conversion.drawn}` : ''
              }${report.conversion.lost ? ` and lost ${report.conversion.lost}` : ''}. ${
                report.defence.lostPositions > 0
                  ? `From lost positions (15% or less) you saved ${report.defence.saved} of ${report.defence.lostPositions}.`
                  : ''
              }`}
        </p>
        {report.conversion.examples.length > 0 && <h3 className={styles.subhead}>Where the win slipped away</h3>}
        <MomentList moments={report.conversion.examples} idPrefix="conversion" />
      </section>

      {report.missedChances.count > 0 && (
        <section className="block" id="missed-chances" aria-labelledby="missed-title">
          <h2 id="missed-title">Missed chances</h2>
          <p className="lead">
            {report.missedChances.count} times your opponent made a mistake and your reply handed the advantage straight back.
          </p>
          <MomentList moments={report.missedChances.examples} idPrefix="missed" />
        </section>
      )}

      <section className="block" id="puzzles" aria-labelledby="puzzles-title">
        <h2 id="puzzles-title">Your own puzzles</h2>
        <p className="lead">Positions from your games where you went wrong. Drag a piece to play the move you should have found.</p>
        <PuzzleTrainer puzzles={puzzles} />
      </section>

      <section className="block" id="games" aria-labelledby="games-title">
        <h2 id="games-title">Games</h2>
        <div className={styles.tableWrap}>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Opponent</th>
                <th>As</th>
                <th>Result</th>
                <th>Opening</th>
                <th className="num">Accuracy</th>
              </tr>
            </thead>
            <tbody>
              {visibleGames.map((game) => (
                <tr key={game.id}>
                  <td>
                    <Link href={`/game/${game.id}`}>{formatDate(game.playedAt)}</Link>
                  </td>
                  <td>
                    {game.opponentName}
                    {game.opponentRating ? <span className="hint"> {game.opponentRating}</span> : null}
                  </td>
                  <td>{sideName(game.playerColor)}</td>
                  <td>{resultFor(game.result, game.playerColor)}</td>
                  <td className={styles.openingCell}>{game.openingName ?? '–'}</td>
                  <td className="num">{game.analysisStatus === 'done' && game.accuracy !== null ? `${Math.round(game.accuracy)}%` : game.analysisStatus === 'failed' ? 'Failed' : '…'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {games.length > visibleGames.length && (
          <p className={styles.more}>
            <button type="button" className="quiet" onClick={() => setShowAllGames(true)}>
              Show all {games.length} games
            </button>
          </p>
        )}
      </section>
    </>
  );
}
