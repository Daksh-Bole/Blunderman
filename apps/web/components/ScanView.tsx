'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { postJson, type Platform } from '@/lib/api';
import styles from './ScanView.module.css';

/** Over-the-board games: type the moves from a scoresheet and add the game to a report. */
export function ScanView() {
  const router = useRouter();
  const [platform, setPlatform] = useState<Platform>('lichess');
  const [username, setUsername] = useState('');
  const [color, setColor] = useState<'w' | 'b'>('w');
  const [result, setResult] = useState<'1-0' | '0-1' | '1/2-1/2'>('1-0');
  const [moves, setMoves] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$/.test(username.trim())) {
      setError('Enter the username your report is under.');
      return;
    }
    setBusy(true);
    try {
      const { jobId } = await postJson<{ jobId: string }>(`/api/players/${platform}/${encodeURIComponent(username.trim())}/games/pgn`, {
        pgn: `${moves.trim()} ${result}`,
        color,
        result,
      });
      router.push(`/report/${platform}/${encodeURIComponent(username.trim().toLowerCase())}?job=${encodeURIComponent(jobId)}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className={styles.scan}>
      <header className={styles.header}>
        <h1>Scan a game</h1>
        <p className={styles.pitch}>Add an over-the-board game to your report. It is analysed like your online games and counted in every section.</p>
      </header>

      <form className={styles.form} onSubmit={submit} noValidate>
        <h2>Type the moves from your scoresheet</h2>
        <div className={styles.fields}>
          <fieldset className="switch">
            <legend className="visually-hidden">Report site</legend>
            <input type="radio" id="scan-lichess" name="scan-platform" checked={platform === 'lichess'} onChange={() => setPlatform('lichess')} />
            <label htmlFor="scan-lichess">Lichess</label>
            <input type="radio" id="scan-chesscom" name="scan-platform" checked={platform === 'chesscom'} onChange={() => setPlatform('chesscom')} />
            <label htmlFor="scan-chesscom">Chess.com</label>
          </fieldset>
          <div>
            <label htmlFor="scan-username">Your username</label>
            <input id="scan-username" type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
          </div>
          <div>
            <label htmlFor="scan-color">You played</label>
            <select id="scan-color" value={color} onChange={(e) => setColor(e.target.value as 'w' | 'b')}>
              <option value="w">White</option>
              <option value="b">Black</option>
            </select>
          </div>
          <div>
            <label htmlFor="scan-result">Result</label>
            <select id="scan-result" value={result} onChange={(e) => setResult(e.target.value as typeof result)}>
              <option value="1-0">1-0, White won</option>
              <option value="0-1">0-1, Black won</option>
              <option value="1/2-1/2">½-½, draw</option>
            </select>
          </div>
        </div>
        <label htmlFor="scan-moves">Moves</label>
        <textarea
          id="scan-moves"
          rows={8}
          value={moves}
          onChange={(e) => setMoves(e.target.value)}
          placeholder="1. e4 e5 2. Nf3 Nc6 3. Bb5 a6"
          spellCheck={false}
        />
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <p>
          <button type="submit" disabled={busy || moves.trim().length < 4}>
            {busy ? 'Adding…' : 'Add game to my report'}
          </button>
        </p>
      </form>
    </div>
  );
}
