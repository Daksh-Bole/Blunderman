'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Platform } from '@/lib/api';
import { platformName } from '@/lib/format';
import { LocalAnalysisError, analyseInBrowser, type LocalProgress } from '@/lib/local/analyse';
import { REPORT_SCOPES, scopeDescription, type ReportScope } from '@/lib/scope';
import progressStyles from './JobProgress.module.css';
import styles from './LocalAnalysis.module.css';

interface LocalAnalysisProps {
  platform: Platform;
  username: string;
  scope: ReportScope;
  /** Start at once, without asking: the person just asked for these games. */
  autoStart: boolean;
  /** A report exists and this run looks for newer games. */
  again?: boolean;
  /** Games of this setting already analysed in this browser, when it needs more. */
  storedInScope?: number;
  onDone: () => void;
  onCancel?: () => void;
}

function describe(progress: LocalProgress, username: string, platform: Platform): string {
  switch (progress.stage) {
    case 'starting':
      return `Starting Stockfish and asking ${platformName(platform)} for ${username}'s games…`;
    case 'importing':
      return `Downloading games: ${progress.imported} so far`;
    case 'analysing':
      return `Checking every move with Stockfish: ${Math.min(progress.analysed, progress.total)} of ${progress.total} new games done`;
    case 'reporting':
      return 'Writing the report…';
    case 'done':
      return 'Done';
    default:
      return 'Waiting…';
  }
}

function fraction(progress: LocalProgress): number | null {
  if (progress.stage !== 'analysing' || progress.total === 0) return null;
  const partial = progress.positionsTotal ? (progress.positionsDone ?? 0) / progress.positionsTotal : 0;
  return Math.min(1, (progress.analysed + partial) / progress.total);
}

function timeLeft(seconds: number): string {
  if (seconds < 45) return 'Less than a minute left.';
  const minutes = Math.round(seconds / 60);
  return minutes <= 1 ? 'About a minute left.' : `About ${minutes} minutes left.`;
}

/**
 * Runs the analysis in this browser for the online demo, which has no server: the games
 * come straight from Lichess or Chess.com and Stockfish runs in Web Workers.
 */
export function LocalAnalysis({ platform, username, scope, autoStart, again = false, storedInScope = 0, onDone, onCancel }: LocalAnalysisProps) {
  const [progress, setProgress] = useState<LocalProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [eta, setEta] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const analysingSince = useRef<{ time: number; done: number } | null>(null);
  const lastPaint = useRef(0);

  const start = useCallback(async () => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    analysingSince.current = null;
    setError(null);
    setEta(null);
    setProgress({ stage: 'starting' });
    try {
      await analyseInBrowser(platform, username, {
        scope,
        signal: abort.signal,
        onProgress: (next) => {
          if (abort.signal.aborted) return;
          const now = performance.now();
          const done = fraction(next);
          // The engines report every position; repaint a few times a second at most.
          if (next.stage === 'analysing' && done !== null) {
            if (!analysingSince.current) analysingSince.current = { time: now, done };
            const since = analysingSince.current;
            if (done - since.done > 0.04) setEta(timeLeft(((now - since.time) / 1000 / (done - since.done)) * (1 - done)));
            if (now - lastPaint.current < 150) return;
          }
          lastPaint.current = now;
          setProgress(next);
        },
      });
      if (!abort.signal.aborted) onDone();
    } catch (err) {
      if (abort.signal.aborted) return;
      setProgress(null);
      setError(err instanceof LocalAnalysisError ? err.message : `The analysis stopped: ${(err as Error).message}`);
    } finally {
      if (controller.current === abort) controller.current = null;
    }
  }, [onDone, platform, scope, username]);

  const stop = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setProgress(null);
    setEta(null);
    onCancel?.();
  }, [onCancel]);

  useEffect(() => {
    if (autoStart) void start();
    return () => controller.current?.abort();
    // Start once per mount; a new player or setting remounts this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (progress) {
    const done = fraction(progress);
    return (
      <section className={progressStyles.panel} aria-live="polite">
        <p className={progressStyles.status}>{describe(progress, username, platform)}</p>
        <div
          className={progressStyles.track}
          role="progressbar"
          aria-label="Analysis progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={done === null ? undefined : Math.round(done * 100)}
        >
          <div className={done === null ? progressStyles.indeterminate : progressStyles.bar} style={done === null ? undefined : { width: `${done * 100}%` }} />
        </div>
        <p className="hint">
          {eta ?? 'This runs on your device, so keep this tab open.'} Games already analysed in this browser are reused.
        </p>
        <p>
          <button type="button" className="quiet" onClick={stop}>
            Stop
          </button>
        </p>
      </section>
    );
  }

  const what = scopeDescription(scope, `${username}'s`);
  const big = REPORT_SCOPES[scope].max > 100;
  const duration = big
    ? 'Up to 500 games can take several minutes on a laptop and much longer on a phone; games already analysed here are reused.'
    : 'It takes a minute or two on a laptop, longer on a phone.';
  return (
    <section className={styles.intro}>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <p>
        {again ? (
          <>Analysing again downloads {what} from {platformName(platform)} and checks any games played since.</>
        ) : storedInScope > 0 ? (
          <>
            This setting needs more of {username}&apos;s games than this browser has: {storedInScope} are analysed so far. Blunderman downloads {what} from{' '}
            {platformName(platform)} and checks the rest with Stockfish, here in your browser.
          </>
        ) : (
          <>
            Blunderman downloads {what} from {platformName(platform)} and checks every move with Stockfish, here in your browser. Nothing is uploaded: the
            games stay in this browser.
          </>
        )}{' '}
        {duration}
      </p>
      <p className={styles.actions}>
        <button type="button" onClick={() => void start()}>
          {error ? 'Try again' : again ? 'Analyse again' : storedInScope > 0 ? `Analyse ${REPORT_SCOPES[scope].label.toLowerCase()}` : `Analyse ${username}'s games`}
        </button>
        {onCancel && (
          <button type="button" className="quiet" onClick={onCancel}>
            Cancel
          </button>
        )}
      </p>
    </section>
  );
}
