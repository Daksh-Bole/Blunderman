'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { postJson, type Platform } from '@/lib/api';
import { DEMO_MODE } from '@/lib/demo';
import { DemoNote } from './DemoNote';
import styles from './ImportForm.module.css';

interface ImportFormProps {
  defaultPlatform?: Platform;
  defaultUsername?: string;
  submitLabel?: string;
}

export function ImportForm({ defaultPlatform = 'lichess', defaultUsername = '', submitLabel = 'Analyse my games' }: ImportFormProps) {
  const router = useRouter();
  const [platform, setPlatform] = useState<Platform>(defaultPlatform);
  const [username, setUsername] = useState(defaultUsername);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demoFor, setDemoFor] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const name = username.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$/.test(name)) {
      setError('Usernames are 2 to 30 letters, numbers, dashes or underscores.');
      return;
    }
    if (DEMO_MODE) {
      setError(null);
      setDemoFor(name);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { jobId, player } = await postJson<{ jobId: string; player: { username: string } }>('/api/imports', {
        platform,
        username: name,
      });
      router.push(`/report/${platform}/${encodeURIComponent(player.username)}?job=${encodeURIComponent(jobId)}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <fieldset className={`switch ${styles.switch}`}>
        <legend className="visually-hidden">Where you play</legend>
        <input type="radio" id="platform-lichess" name="platform" checked={platform === 'lichess'} onChange={() => setPlatform('lichess')} />
        <label htmlFor="platform-lichess">Lichess</label>
        <input type="radio" id="platform-chesscom" name="platform" checked={platform === 'chesscom'} onChange={() => setPlatform('chesscom')} />
        <label htmlFor="platform-chesscom">Chess.com</label>
      </fieldset>
      <div className={styles.row}>
        <label htmlFor="username" className="visually-hidden">
          Username
        </label>
        <input
          id="username"
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder={platform === 'lichess' ? 'Your Lichess username' : 'Your Chess.com username'}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'import-error' : 'import-hint'}
        />
        <button type="submit" disabled={busy}>
          {busy ? 'Starting…' : submitLabel}
        </button>
      </div>
      {error ? (
        <p id="import-error" className="error-text" role="alert">
          {error}
        </p>
      ) : demoFor ? (
        <DemoNote>
          This online demo runs without its analysis server, so it can&apos;t download {demoFor}&apos;s games. The sample report shows everything a
          report contains. To analyse your own games, run Blunderman on your computer.
        </DemoNote>
      ) : (
        <p id="import-hint" className="hint">
          Your last 100 games. Public games only, no sign-in needed.
        </p>
      )}
    </form>
  );
}
