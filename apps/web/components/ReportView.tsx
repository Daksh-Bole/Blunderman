'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, postJson, type GameSummary, type Platform, type Puzzle, type ReportPlatform, type ReportResponse } from '@/lib/api';
import { DEMO_MODE } from '@/lib/demo';
import { formatDate, percent, platformName, resultFor, sideName } from '@/lib/format';
import { loadLocalReport } from '@/lib/local/analyse';
import { DEFAULT_SCOPE, REPORT_SCOPES, rememberScope, rememberedScope, scopeDescription, type ReportScope } from '@/lib/scope';
import { ClockChart, PhaseChart, ScoreBar } from './charts';
import { ImportForm } from './ImportForm';
import { JobProgress } from './JobProgress';
import { LocalAnalysis } from './LocalAnalysis';
import { MomentList } from './MomentList';
import { PuzzleTrainer } from './PuzzleTrainer';
import { ScopePicker } from './ScopePicker';
import styles from './ReportView.module.css';

interface ReportViewProps {
  platform: ReportPlatform;
  username: string;
  jobId: string | null;
  /** Online demo only: start analysing in the browser at once (the person just used the import form). */
  analyse?: boolean;
  /** The setting in the address: last 100 or 500 games, or the last three months. */
  scope?: ReportScope | null;
}

/** What the API says about a setting: whether the stored games cover it, and how many it holds. */
interface ScopeInfo {
  id: ReportScope;
  covered: boolean;
  games: number;
}

type ScopedReport = ReportResponse & { scope?: ScopeInfo };

type State =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'needs-games'; storedInScope: number }
  | { status: 'empty' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: ScopedReport; games: GameSummary[]; puzzles: Puzzle[]; local: boolean };

/** In the online demo, reports for real players are analysed in, and kept by, the browser. */
const analysedInBrowser = (platform: ReportPlatform): platform is Platform => DEMO_MODE && platform !== 'demo';

/** The sample report is static (public/demo); every other report comes from the API, built for the setting. */
function reportSources(platform: ReportPlatform, username: string, scope: ReportScope) {
  if (platform === 'demo') return { report: '/demo/report.json', games: '/demo/games.json', puzzles: '/demo/puzzles.json' };
  const base = `/api/players/${platform}/${encodeURIComponent(username)}`;
  return { report: `${base}/report?scope=${scope}`, games: `${base}/games?limit=500&scope=${scope}`, puzzles: `${base}/puzzles?scope=${scope}` };
}

const SECTION_FOR: Record<string, string> = {
  openings: '#openings',
  time: '#clock',
  phases: '#phases',
  conversion: '#winning-positions',
  missedChances: '#missed-chances',
};

export function ReportView({ platform, username, jobId: initialJob, analyse = false, scope: urlScope = null }: ReportViewProps) {
  const router = useRouter();
  const [jobId, setJobId] = useState(initialJob);
  const [state, setState] = useState<State>({ status: 'loading' });
  const [scope, setScope] = useState<ReportScope>(urlScope ?? DEFAULT_SCOPE);
  // Analyse without asking when the person came from the import form or just picked a setting.
  const [autoStart, setAutoStart] = useState(analyse);
  // The sample is a fixed set of 80 games, so it has no settings.
  const showScopes = platform !== 'demo';

  // With no setting in the address, use the one chosen last time in this browser.
  useEffect(() => {
    if (!urlScope && showScopes) setScope(rememberedScope());
  }, [urlScope, showScopes]);

  const pathFor = useCallback((next: ReportScope) => `/report/${platform}/${encodeURIComponent(username)}?scope=${next}`, [platform, username]);

  const load = useCallback(async () => {
    try {
      if (analysedInBrowser(platform)) {
        const local = await loadLocalReport(platform, username, scope);
        if (local.status === 'ready') {
          setState({ status: 'ready', data: local.report.response, games: local.report.games, puzzles: local.report.puzzles, local: true });
        } else if (local.status === 'needs-games') {
          setState({ status: 'needs-games', storedInScope: local.storedInScope });
        } else {
          setState({ status: local.status === 'empty' ? 'empty' : 'missing' });
        }
        return;
      }
      const sources = reportSources(platform, username, scope);
      const [data, games, puzzles] = await Promise.all([
        api<ScopedReport>(sources.report),
        api<{ games: GameSummary[] }>(sources.games),
        api<{ puzzles: Puzzle[] }>(sources.puzzles),
      ]);
      setState({ status: 'ready', data, games: games.games, puzzles: puzzles.puzzles, local: false });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) setState({ status: 'missing' });
      else setState({ status: 'error', message: (error as Error).message });
    }
  }, [platform, username, scope]);

  useEffect(() => {
    void load();
  }, [load]);

  const pickScope = useCallback(
    (next: ReportScope) => {
      rememberScope(next);
      setAutoStart(true);
      setState({ status: 'loading' });
      setScope(next);
      router.replace(pathFor(next), { scroll: false });
    },
    [pathFor, router],
  );

  const onLocalDone = useCallback(() => {
    setAutoStart(false);
    router.replace(pathFor(scope), { scroll: false });
    void load();
  }, [load, pathFor, router, scope]);

  const onJobDone = useCallback(() => {
    setJobId(null);
    router.replace(pathFor(scope), { scroll: false });
    void load();
  }, [load, pathFor, router, scope]);

  /** With the server: download and analyse everything the current setting needs. */
  const importScope = useCallback(async () => {
    const { jobId: id } = await postJson<{ jobId: string }>('/api/imports', { platform, username, scope });
    setJobId(id);
  }, [platform, scope, username]);

  const canImport = !DEMO_MODE && (platform === 'lichess' || platform === 'chesscom');

  return (
    <div className={styles.report}>
      <header className={styles.header}>
        <p className={styles.source}>{platform === 'demo' ? 'Sample report on synthetic games' : `${platformName(platform)} player`}</p>
        <h1>{state.status === 'ready' ? state.data.player.displayName : username}</h1>
        {showScopes && (
          <div className={styles.scopes}>
            <ScopePicker name="report-scope" value={scope} onChange={pickScope} disabled={Boolean(jobId)} />
          </div>
        )}
        {jobId && <JobProgress jobId={jobId} onDone={onJobDone} />}
      </header>

      {state.status === 'loading' && !jobId && <p>Loading the report…</p>}
      {state.status === 'error' && <p className="error-text">{state.message}</p>}
      {state.status === 'missing' && analysedInBrowser(platform) && (
        <LocalAnalysis key={`new-${scope}`} platform={platform} username={username} scope={scope} autoStart={autoStart} onDone={onLocalDone} />
      )}
      {state.status === 'needs-games' && analysedInBrowser(platform) && (
        <LocalAnalysis
          key={`more-${scope}`}
          platform={platform}
          username={username}
          scope={scope}
          storedInScope={state.storedInScope}
          autoStart={autoStart}
          onDone={onLocalDone}
        />
      )}
      {state.status === 'empty' && analysedInBrowser(platform) && (
        <section className={styles.empty}>
          <p>
            {username} played no games in the last {REPORT_SCOPES[scope].months ?? 3} months, as of the last download. Pick another setting, or look for new
            games.
          </p>
          <LocalAnalysis key={`empty-${scope}`} platform={platform} username={username} scope={scope} autoStart={false} again onDone={onLocalDone} />
        </section>
      )}
      {state.status === 'missing' && !analysedInBrowser(platform) && !jobId && (
        <section className={styles.empty}>
          <p>
            No games have been analysed for {username}
            {showScopes ? ` in ${REPORT_SCOPES[scope].label.toLowerCase()}` : ''} yet.
          </p>
          {canImport && <ImportForm defaultPlatform={platform as Platform} defaultUsername={username} defaultScope={scope} />}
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
          scope={scope}
          importing={Boolean(jobId)}
          onImportScope={importScope}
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
  scope,
  importing,
  onImportScope,
  onLocalDone,
}: {
  data: ScopedReport;
  games: GameSummary[];
  puzzles: Puzzle[];
  canImport: boolean;
  platform: ReportPlatform;
  local: boolean;
  scope: ReportScope;
  importing: boolean;
  onImportScope: () => Promise<void>;
  onLocalDone: () => void;
}) {
  const { report, player } = data;
  const { overall } = report;
  const [refreshing, setRefreshing] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [showAllGames, setShowAllGames] = useState(false);
  const visibleGames = showAllGames ? games : games.slice(0, 20);
  const [showAllOpenings, setShowAllOpenings] = useState(false);
  // Openings come most played first; the long tail of one-game openings waits behind a button.
  const visibleOpenings = showAllOpenings
    ? report.openings
    : report.openings.filter((opening, index) => index < 12 || opening.verdict === 'weak' || opening.verdict === 'strong');
  const incomplete = canImport && data.scope && !data.scope.covered;

  return (
    <>
      <section className={styles.summary}>
        <p className={styles.sample}>
          {report.sample.games} games from {formatDate(report.sample.from)} to {formatDate(report.sample.to)},{' '}
          {report.sample.moves.toLocaleString('en-GB')} of your moves checked by Stockfish{local ? ' in this browser' : ''}.
        </p>
        {incomplete && !importing && (
          <div className={styles.incomplete}>
            <p>
              This report has {data.scope!.games} of {scopeDescription(scope)}. Download and analyse the rest to complete it.
            </p>
            <button
              type="button"
              onClick={() => {
                setImportError(null);
                onImportScope().catch((error: Error) => setImportError(error.message));
              }}
            >
              Analyse {REPORT_SCOPES[scope].label.toLowerCase()}
            </button>
            {importError && <p className="error-text">{importError}</p>}
          </div>
        )}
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
                scope={scope}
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
              <ImportForm defaultPlatform={platform as Platform} defaultUsername={player.username} defaultScope={scope} submitLabel="Analyse new games" />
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
