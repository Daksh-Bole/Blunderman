'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { postJson, type Platform } from '@/lib/api';
import { DEMO_MODE } from '@/lib/demo';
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

  async function submit(event: FormEvent) {
    event.preventDefault();
    const name = username.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$/.test(name)) {
      setError('Usernames are 2 to 30 letters, numbers, dashes or underscores.');
      return;
    }
    if (DEMO_MODE) {
      // The online demo has no server: the report page analyses the games in the browser.
      setError(null);
      router.push(`/report/${platform}/${encodeURIComponent(name)}?analyse=1`);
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
      ) : (
        <p id="import-hint" className="hint">
          {DEMO_MODE
            ? 'Your last 100 games, analysed by Stockfish in your browser. Public games only, no sign-in needed.'
            : 'Your last 100 games. Public games only, no sign-in needed.'}
        </p>
      )}
    </form>
  );
}
