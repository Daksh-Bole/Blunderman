'use client';

import { decodeScoresheet, parseTypedMoves, type DecodeResult, type DecodedMove } from '@blunderman/core/scoresheet';
import { useRouter } from 'next/navigation';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { ApiError, api, postJson, type Platform, type PositionAnalysis } from '@/lib/api';
import { DEMO_MODE } from '@/lib/demo';
import { Board } from './Board';
import { DemoNote } from './DemoNote';
import styles from './ScanView.module.css';

interface SquareReading {
  square: string;
  piece: string | null;
  confidence: number;
}

interface BoardScan {
  fen: string;
  placement: string;
  flipped: boolean;
  mode: string;
  squares: SquareReading[];
  lowConfidence: string[];
  warnings: string[];
}

const PALETTE = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];
const SYMBOL: Record<string, string> = {
  wK: '♔', wQ: '♕', wR: '♖', wB: '♗', wN: '♘', wP: '♙', bK: '♚', bQ: '♛', bR: '♜', bB: '♝', bN: '♞', bP: '♟',
};
const FILES = 'abcdefgh';

/** Placement map from the "rnbqkbnr/pppppppp/..." part of a FEN. */
function readPlacement(placement: string): Record<string, string> {
  const map: Record<string, string> = {};
  placement.split('/').forEach((row, r) => {
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) file += Number(ch);
      else {
        map[`${FILES[file]}${8 - r}`] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase();
        file++;
      }
    }
  });
  return map;
}

function writeFen(map: Record<string, string>, turn: 'w' | 'b'): string {
  const rows: string[] = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = '';
    let empty = 0;
    for (const file of FILES) {
      const piece = map[`${file}${rank}`];
      if (!piece) empty++;
      else {
        if (empty) row += empty;
        empty = 0;
        row += piece[0] === 'w' ? piece[1] : piece[1]!.toLowerCase();
      }
    }
    rows.push(row + (empty ? empty : ''));
  }
  let castling = '';
  if (map.e1 === 'wK' && map.h1 === 'wR') castling += 'K';
  if (map.e1 === 'wK' && map.a1 === 'wR') castling += 'Q';
  if (map.e8 === 'bK' && map.h8 === 'bR') castling += 'k';
  if (map.e8 === 'bK' && map.a8 === 'bR') castling += 'q';
  return `${rows.join('/')} ${turn} ${castling || '-'} - 0 1`;
}

const percentWhite = (analysis: PositionAnalysis) => Math.round(analysis.winWhite);

export function ScanView() {
  return (
    <div className={styles.scan}>
      <header className={styles.header}>
        <h1>Scan a game</h1>
        <p className={styles.pitch}>
          Bring over-the-board chess into Blunderman: read a position from a screenshot or photo, or type the moves from a scoresheet and add the game
          to your report.
        </p>
      </header>
      <BoardScanner />
      <ScoresheetEntry />
    </div>
  );
}

function BoardScanner() {
  if (DEMO_MODE) return <BoardScannerPreview />;
  return <LiveBoardScanner />;
}

/** The online demo has no vision service, so it shows what a scan looks like instead. */
function BoardScannerPreview() {
  return (
    <section className={styles.section} aria-labelledby="scan-board">
      <h2 id="scan-board">Read a position from a picture</h2>
      <DemoNote showSample={false}>
        Reading boards from pictures needs Blunderman&apos;s vision service, which this online demo doesn&apos;t run. Here is a screenshot of a
        scan: the board was read square by square, and the hard-to-read squares are outlined for you to check.
      </DemoNote>
      <figure className={styles.preview}>
        <img
          src="/screens/scan-board.webp"
          width={1072}
          height={816}
          alt="A chess screenshot read into an editable board, with the best move from Stockfish drawn as a green arrow"
        />
      </figure>
    </section>
  );
}

function LiveBoardScanner() {
  const [scan, setScan] = useState<BoardScan | null>(null);
  const [placement, setPlacement] = useState<Record<string, string>>({});
  const [turn, setTurn] = useState<'w' | 'b'>('w');
  const [flipped, setFlipped] = useState(false);
  const [brush, setBrush] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<PositionAnalysis | null>(null);
  const [mode, setMode] = useState<'auto' | 'photo'>('auto');
  const [busy, setBusy] = useState<'reading' | 'analysing' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy('reading');
    setError(null);
    setAnalysis(null);
    const form = new FormData();
    form.append('image', file);
    form.append('mode', mode);
    try {
      const result = await api<BoardScan>('/api/scans/board', { method: 'POST', body: form });
      setScan(result);
      setPlacement(readPlacement(result.placement));
      setFlipped(result.flipped);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 503 ? 'Board scanning is not switched on for this server.' : (err as Error).message);
    } finally {
      setBusy(null);
      event.target.value = '';
    }
  }

  function paint(square: string) {
    if (brush === null) return;
    setPlacement((current) => {
      const next = { ...current };
      if (brush === 'empty' || next[square] === brush) delete next[square];
      else next[square] = brush;
      return next;
    });
    setAnalysis(null);
  }

  async function analyse() {
    setBusy('analysing');
    setError(null);
    try {
      setAnalysis(await postJson<PositionAnalysis>('/api/positions/analyse', { fen: writeFen(placement, turn) }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const fen = writeFen(placement, turn);
  const doubtful = new Set(scan?.lowConfidence ?? []);
  const squareStyles = Object.fromEntries([...doubtful].map((sq) => [sq, { boxShadow: 'inset 0 0 0 3px var(--mistake)' }]));

  return (
    <section className={styles.section} aria-labelledby="scan-board">
      <h2 id="scan-board">Read a position from a picture</h2>
      <p className={styles.lead}>
        Screenshots from any chess site work best. Photos of a real board are experimental: the board is flattened automatically, but expect to fix a
        few squares.
      </p>
      <div className={styles.uploadRow}>
        <fieldset className="switch">
          <legend className="visually-hidden">Picture type</legend>
          <input type="radio" id="mode-auto" name="mode" checked={mode === 'auto'} onChange={() => setMode('auto')} />
          <label htmlFor="mode-auto">Screenshot</label>
          <input type="radio" id="mode-photo" name="mode" checked={mode === 'photo'} onChange={() => setMode('photo')} />
          <label htmlFor="mode-photo">Photo of a board</label>
        </fieldset>
        <label className={`button ${styles.fileButton}`}>
          {busy === 'reading' ? 'Reading the board…' : 'Choose a picture'}
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={upload} disabled={busy !== null} className="visually-hidden" />
        </label>
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      {scan && (
        <div className={styles.editor}>
          <div className={styles.boardColumn}>
            <Board
              id="scan-editor"
              fen={fen}
              orientation={flipped ? 'black' : 'white'}
              onSquareClick={paint}
              squareStyles={squareStyles}
              arrows={analysis?.bestUci ? [{ uci: analysis.bestUci, tone: 'best' }] : []}
            />
          </div>
          <div className={styles.controls}>
            {scan.warnings.length > 0 && (
              <ul className={styles.warnings}>
                {scan.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            <p>
              {doubtful.size === 0
                ? 'Every square was read with high confidence. Check it against your picture anyway.'
                : `${doubtful.size} square${doubtful.size === 1 ? ' was' : 's were'} hard to read and ${doubtful.size === 1 ? 'is' : 'are'} outlined in orange.`}{' '}
              To fix a square, pick a piece below, then click the square.
            </p>
            <div className={styles.palette} role="group" aria-label="Pieces">
              {PALETTE.map((code) => (
                <button
                  key={code}
                  type="button"
                  className={`${styles.swatch} ${brush === code ? styles.selected : ''}`}
                  onClick={() => setBrush(brush === code ? null : code)}
                  aria-pressed={brush === code}
                  aria-label={`${code[0] === 'w' ? 'White' : 'Black'} ${{ K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' }[code[1]!]}`}
                >
                  {SYMBOL[code]}
                </button>
              ))}
              <button
                type="button"
                className={`${styles.swatch} ${styles.eraser} ${brush === 'empty' ? styles.selected : ''}`}
                onClick={() => setBrush(brush === 'empty' ? null : 'empty')}
                aria-pressed={brush === 'empty'}
              >
                Clear
              </button>
            </div>
            <div className={styles.row}>
              <fieldset className="switch">
                <legend className="visually-hidden">Side to move</legend>
                <input type="radio" id="turn-w" name="turn" checked={turn === 'w'} onChange={() => setTurn('w')} />
                <label htmlFor="turn-w">White to move</label>
                <input type="radio" id="turn-b" name="turn" checked={turn === 'b'} onChange={() => setTurn('b')} />
                <label htmlFor="turn-b">Black to move</label>
              </fieldset>
              <button type="button" className="quiet" onClick={() => setFlipped((f) => !f)}>
                Flip board
              </button>
            </div>
            <label htmlFor="scan-fen" className={styles.fenLabel}>
              FEN
            </label>
            <input id="scan-fen" type="text" readOnly value={fen} onFocus={(e) => e.target.select()} />
            <p>
              <button type="button" onClick={analyse} disabled={busy !== null}>
                {busy === 'analysing' ? 'Analysing…' : 'Analyse this position'}
              </button>
            </p>
            {analysis && (
              <div className={styles.analysis} aria-live="polite">
                {analysis.gameOver ? (
                  <p>The game is over in this position.</p>
                ) : (
                  <>
                    <p className={styles.best}>
                      Best move: <strong>{analysis.bestSan}</strong>
                    </p>
                    <p>
                      White&apos;s win chance {percentWhite(analysis)}%, Black&apos;s {100 - percentWhite(analysis)}%.
                    </p>
                    {analysis.pv.length > 1 && <p className="hint">Line: {analysis.pv.join(' ')}</p>}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function ScoresheetEntry() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [decoded, setDecoded] = useState<DecodeResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [platform, setPlatform] = useState<Platform>('lichess');
  const [username, setUsername] = useState('');
  const [color, setColor] = useState<'w' | 'b'>('w');
  const [result, setResult] = useState<'1-0' | '0-1' | '1/2-1/2'>('1-0');
  const [busy, setBusy] = useState<'checking' | 'adding' | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** The decoder runs in the browser; the timeout lets "Checking…" paint before it starts. */
  function check(input = text) {
    setBusy('checking');
    setError(null);
    setCopied(false);
    window.setTimeout(() => {
      try {
        const plies = parseTypedMoves(input);
        if (plies.length === 0) throw new Error('No moves found. Type them like 1. e4 e5 2. Nf3.');
        if (plies.length > 600) throw new Error('That is more than 300 moves. Check one game at a time.');
        setDecoded(decodeScoresheet(plies));
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusy(null);
      }
    }, 30);
  }

  async function copy() {
    if (!decoded) return;
    try {
      await navigator.clipboard.writeText(decoded.movetext);
      setCopied(true);
    } catch {
      setError('Your browser blocked copying. Select the moves in the box above instead.');
    }
  }

  /** Accept an alternative for one move: rewrite that move in the text and check again. */
  function choose(ply: number, san: string) {
    if (!decoded) return;
    const moves = decoded.moves.map((m) => (m.ply === ply ? san : m.san));
    const rebuilt = moves.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m)).join(' ');
    setText(rebuilt);
    void check(rebuilt);
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!decoded) return;
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$/.test(username.trim())) {
      setError('Enter the username your report is under.');
      return;
    }
    setBusy('adding');
    setError(null);
    try {
      const { jobId } = await postJson<{ jobId: string }>(`/api/players/${platform}/${encodeURIComponent(username.trim())}/games/pgn`, {
        pgn: `${decoded.movetext} ${result}`,
        color,
        result,
      });
      router.push(`/report/${platform}/${encodeURIComponent(username.trim().toLowerCase())}?job=${encodeURIComponent(jobId)}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  }

  const rows: { number: number; white?: DecodedMove; black?: DecodedMove }[] = [];
  decoded?.moves.forEach((move, i) => {
    if (i % 2 === 0) rows.push({ number: i / 2 + 1, white: move });
    else rows[rows.length - 1]!.black = move;
  });
  const doubts = decoded?.moves.filter((m) => m.confidence < 0.6).length ?? 0;
  const fixes = decoded?.moves.filter((m) => m.changed && m.confidence >= 0.6 && m.readings.length > 0).length ?? 0;

  const cell = (move?: DecodedMove) =>
    move ? (
      <td className={move.confidence < 0.6 ? styles.doubt : move.changed ? styles.fixed : undefined}>
        <span className={styles.san}>{move.san}</span>
        {move.changed && <span className={styles.was}>{move.readings[0] ? `was ${move.readings[0]}` : 'unreadable'}</span>}
        {move.confidence < 0.6 && move.alternatives.length > 0 && (
          <span className={styles.alternatives}>
            or{' '}
            {move.alternatives.map((alt) => (
              <button key={alt} type="button" className={styles.alt} onClick={() => choose(move.ply, alt)}>
                {alt}
              </button>
            ))}
          </span>
        )}
      </td>
    ) : (
      <td />
    );

  return (
    <section className={styles.section} aria-labelledby="scan-sheet">
      <h2 id="scan-sheet">Type the moves from your scoresheet</h2>
      <p className={styles.lead}>
        Type them as written, mistakes included: Blunderman checks every move against the rules and fixes the ones that were misread or miswritten.
        Use ? for a move you cannot read.
      </p>
      <label htmlFor="sheet-moves" className="visually-hidden">
        Moves
      </label>
      <textarea
        id="sheet-moves"
        rows={6}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. 0-0 Be7"
        spellCheck={false}
      />
      <p>
        <button type="button" onClick={() => void check()} disabled={busy !== null || text.trim().length < 2}>
          {busy === 'checking' ? 'Checking…' : 'Check the moves'}
        </button>
      </p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      {decoded && (
        <div className={styles.decoded}>
          {!decoded.complete && decoded.stoppedAt !== null && (
            <p className="error-text">These moves reach checkmate or stalemate before the end of what you typed, so the moves after that were left out.</p>
          )}
          <p>
            {decoded.moves.length} moves read.{' '}
            {fixes === 0 ? 'Nothing needed fixing.' : `${fixes} ${fixes === 1 ? 'move was' : 'moves were'} corrected (green).`}{' '}
            {doubts > 0 ? `${doubts} ${doubts === 1 ? 'is' : 'are'} a guess (orange): pick the right one if it is wrong.` : ''}
          </p>
          <div className={styles.sheetWrap}>
            <table className={styles.sheet}>
              <thead>
                <tr>
                  <th className="num">Move</th>
                  <th>White</th>
                  <th>Black</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.number}>
                    <td className="num">{row.number}</td>
                    {cell(row.white)}
                    {cell(row.black)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className={styles.copyRow}>
            <button type="button" className="quiet" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy the moves'}
            </button>
            <span className="hint">Paste them into any chess site&apos;s analysis board.</span>
          </p>

          {DEMO_MODE ? (
            <DemoNote>
              Adding a game to a report needs Blunderman&apos;s analysis server, which this online demo doesn&apos;t run. Copy the moves, or run
              Blunderman on your computer to add over-the-board games to your report.
            </DemoNote>
          ) : (
          <form className={styles.addForm} onSubmit={add} noValidate>
            <h3>Add this game to your report</h3>
            <div className={styles.fields}>
              <fieldset className="switch">
                <legend className="visually-hidden">Report site</legend>
                <input type="radio" id="add-lichess" name="add-platform" checked={platform === 'lichess'} onChange={() => setPlatform('lichess')} />
                <label htmlFor="add-lichess">Lichess</label>
                <input type="radio" id="add-chesscom" name="add-platform" checked={platform === 'chesscom'} onChange={() => setPlatform('chesscom')} />
                <label htmlFor="add-chesscom">Chess.com</label>
              </fieldset>
              <div>
                <label htmlFor="add-username">Your username</label>
                <input id="add-username" type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
              </div>
              <div>
                <label htmlFor="add-color">You played</label>
                <select id="add-color" value={color} onChange={(e) => setColor(e.target.value as 'w' | 'b')}>
                  <option value="w">White</option>
                  <option value="b">Black</option>
                </select>
              </div>
              <div>
                <label htmlFor="add-result">Result</label>
                <select id="add-result" value={result} onChange={(e) => setResult(e.target.value as typeof result)}>
                  <option value="1-0">1-0, White won</option>
                  <option value="0-1">0-1, Black won</option>
                  <option value="1/2-1/2">½-½, draw</option>
                </select>
              </div>
            </div>
            <p>
              <button type="submit" disabled={busy !== null}>
                {busy === 'adding' ? 'Adding…' : 'Add game to my report'}
              </button>
            </p>
          </form>
          )}
        </div>
      )}
    </section>
  );
}
