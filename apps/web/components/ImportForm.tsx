'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { postJson, type Platform } from '@/lib/api';
import { DEMO_MODE } from '@/lib/demo';
import { DEFAULT_SCOPE, rememberScope, rememberedScope, scopeDescription, type ReportScope } from '@/lib/scope';
import { ScopePicker } from './ScopePicker';
import styles from './ImportForm.module.css';

interface ImportFormProps {
  defaultPlatform?: Platform;
  defaultUsername?: string;
  /** Which games to analyse; without one, the setting chosen last time in this browser. */
  defaultScope?: ReportScope;
  submitLabel?: string;
}

export function ImportForm({ defaultPlatform = 'lichess', defaultUsername = '', defaultScope, submitLabel = 'Analyse my games' }: ImportFormProps) {
  const router = useRouter();
  const [platform, setPlatform] = useState<Platform>(defaultPlatform);
  const [username, setUsername] = useState(defaultUsername);
  const [scope, setScope] = useState<ReportScope>(defaultScope ?? DEFAULT_SCOPE);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Read after the first render: the server can't see this browser's storage.
  useEffect(() => {
    if (!defaultScope) setScope(rememberedScope());
  }, [defaultScope]);

  const chooseScope = (next: ReportScope) => {
    setScope(next);
    rememberScope(next);
  };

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
      router.push(`/report/${platform}/${encodeURIComponent(name)}?analyse=1&scope=${scope}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { jobId, player } = await postJson<{ jobId: string; player: { username: string } }>('/api/imports', {
        platform,
        username: name,
        scope,
      });
      router.push(`/report/${platform}/${encodeURIComponent(player.username)}?job=${encodeURIComponent(jobId)}&scope=${scope}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <div className={styles.options}>
        <fieldset className={`switch ${styles.switch}`}>
          <legend className="visually-hidden">Where you play</legend>
          <input type="radio" id="platform-lichess" name="platform" checked={platform === 'lichess'} onChange={() => setPlatform('lichess')} />
          <label htmlFor="platform-lichess">Lichess</label>
          <input type="radio" id="platform-chesscom" name="platform" checked={platform === 'chesscom'} onChange={() => setPlatform('chesscom')} />
          <label htmlFor="platform-chesscom">Chess.com</label>
        </fieldset>
        <ScopePicker name="import-scope" value={scope} onChange={chooseScope} />
      </div>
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
          {capitalise(scopeDescription(scope))}
          {DEMO_MODE ? ', analysed by Stockfish in your browser.' : '.'} Public games only, no sign-in needed.
        </p>
      )}
    </form>
  );
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
