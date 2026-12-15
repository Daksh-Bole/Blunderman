'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Platform } from '@/lib/api';
import { platformName } from '@/lib/format';
import { BROWSER_MAX_GAMES, LocalAnalysisError, analyseInBrowser, type LocalProgress } from '@/lib/local/analyse';
import progressStyles from './JobProgress.module.css';
import styles from './LocalAnalysis.module.css';

interface LocalAnalysisProps {
  platform: Platform;
  username: string;
  /** Start at once, without asking: the person just submitted the import form. */
  autoStart: boolean;
  /** Whether a report from an earlier run exists, which changes the wording. */
  again?: boolean;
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
      return `Checking every move with Stockfish: ${Math.min(progress.analysed, progress.total)} of ${progress.total} games done`;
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
 * Runs the whole analysis in this browser for the online demo, which has no server:
 * the games come straight from Lichess or Chess.com and Stockfish runs in Web Workers.
 */
export function LocalAnalysis({ platform, username, autoStart, again = false, onDone, onCancel }: LocalAnalysisProps) {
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
  }, [onDone, platform, username]);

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
    // Start once per page; `start` changes identity when the player does, which remounts this.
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
          {eta ?? 'This runs on your device, so keep this tab open.'} The report appears here when it is ready.
        </p>
        <p>
          <button type="button" className="quiet" onClick={stop}>
            Stop
          </button>
        </p>
      </section>
    );
  }

  return (
    <section className={styles.intro}>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <p>
        {again ? 'Analysing again downloads' : 'Blunderman downloads'} {username}&apos;s last {BROWSER_MAX_GAMES} games from {platformName(platform)} and checks
        every move with Stockfish, here in your browser. Nothing is uploaded: the report is kept in this browser only. It takes a minute or two on a laptop,
        longer on a phone.
      </p>
      <p className={styles.actions}>
        <button type="button" onClick={() => void start()}>
          {error ? 'Try again' : again ? 'Analyse again' : `Analyse ${username}'s games`}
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
