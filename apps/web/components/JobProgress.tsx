'use client';

import { useEffect, useState } from 'react';
import type { JobProgress as Progress } from '@/lib/api';
import styles from './JobProgress.module.css';

interface JobProgressProps {
  jobId: string;
  onDone: () => void;
}

function describe(progress: Progress | null): string {
  if (!progress) return 'Waiting for a free analysis worker…';
  switch (progress.stage) {
    case 'importing':
      return progress.imported > 0 ? `Downloading your games: ${progress.imported} so far` : 'Downloading your games…';
    case 'analysing':
      return progress.total === 0
        ? 'No new games to analyse'
        : `Checking every move with Stockfish: game ${Math.min(progress.analysed + 1, progress.total)} of ${progress.total}`;
    case 'reporting':
      return 'Writing your report…';
    case 'done':
      return 'Done';
    default:
      return 'Waiting for a free analysis worker…';
  }
}

function fraction(progress: Progress | null): number | null {
  if (!progress || progress.stage !== 'analysing' || progress.total === 0) return null;
  const partial = progress.positionsTotal ? (progress.positionsDone ?? 0) / progress.positionsTotal : 0;
  return Math.min(1, (progress.analysed + partial) / progress.total);
}

/** Follows a background job over server-sent events until it finishes. */
export function JobProgress({ jobId, onDone }: JobProgressProps) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const source = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
    const read = (event: MessageEvent) => JSON.parse(event.data as string);
    source.addEventListener('state', (event) => {
      const data = read(event as MessageEvent);
      if (data.progress && typeof data.progress === 'object') setProgress(data.progress as Progress);
    });
    source.addEventListener('progress', (event) => setProgress(read(event as MessageEvent) as Progress));
    source.addEventListener('completed', () => {
      source.close();
      onDone();
    });
    source.addEventListener('failed', (event) => {
      source.close();
      const message = (read(event as MessageEvent) as { error?: string }).error ?? 'The import failed';
      setError(/404/.test(message) ? 'We could not find that username. Check the spelling and the site.' : message);
    });
    return () => source.close();
  }, [jobId, onDone]);

  const done = fraction(progress);
  return (
    <section className={styles.panel} aria-live="polite">
      {error ? (
        <p className="error-text">{error}</p>
      ) : (
        <>
          <p className={styles.status}>{describe(progress)}</p>
          <div
            className={styles.track}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={done === null ? undefined : Math.round(done * 100)}
          >
            <div className={done === null ? styles.indeterminate : styles.bar} style={done === null ? undefined : { width: `${done * 100}%` }} />
          </div>
          <p className="hint">Analysis takes a few seconds per game. You can leave this page open; the report appears when it is ready.</p>
        </>
      )}
    </section>
  );
}
