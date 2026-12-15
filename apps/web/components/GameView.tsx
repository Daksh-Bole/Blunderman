'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, type AnalyzedMove, type GameDetail } from '@/lib/api';
import { DEMO_MODE, gameDataPath } from '@/lib/demo';
import { GLYPHS, formatClock, formatDate, moveLabel, resultFor, sideName } from '@/lib/format';
import { Board, toneFor, type BoardArrow } from './Board';
import { EvalField, type FieldMarker } from './EvalField';
import styles from './GameView.module.css';

const toWhite = (move: AnalyzedMove, win: number) => (move.color === 'w' ? win : 100 - win);

export function GameView({ id, initialPly }: { id: string; initialPly: number | null }) {
  const [game, setGame] = useState<GameDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Index of the move about to be played; equal to moves.length at the final position.
  const [current, setCurrent] = useState(initialPly ? Math.max(0, initialPly - 1) : 0);

  useEffect(() => {
    const path = gameDataPath(id);
    if (!path) {
      setError(DEMO_MODE ? 'This online demo only has the sample games.' : 'There is no game with this id.');
      return;
    }
    api<GameDetail>(path)
      .then(setGame)
      .catch((err: Error) => setError(err instanceof ApiError && err.status === 404 ? 'There is no game with this id.' : err.message));
  }, [id]);

  const moves = game?.moves ?? [];
  const last = moves.length;
  const sheet = useRef<HTMLOListElement>(null);

  // Keep the selected move visible in the scoresheet, scrolling only the list, not the page.
  useEffect(() => {
    const list = sheet.current;
    const active = list?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!list || !active) return;
    const top = active.offsetTop;
    if (top < list.scrollTop || top + active.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = top - list.clientHeight / 2;
    }
  }, [current, game]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement | null)?.closest('input, textarea, [role="slider"]')) return;
      if (event.key === 'ArrowLeft') setCurrent((c) => Math.max(0, c - 1));
      if (event.key === 'ArrowRight') setCurrent((c) => Math.min(last, c + 1));
      if (event.key === 'Home') setCurrent(0);
      if (event.key === 'End') setCurrent(last);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [last]);

  const whiteWins = useMemo(
    () => (moves.length === 0 ? [] : [toWhite(moves[0]!, moves[0]!.winBefore), ...moves.map((m) => toWhite(m, m.winAfter))]),
    [moves],
  );
  const markers = useMemo<FieldMarker[]>(
    () =>
      moves
        .map((m, i) => ({ m, i }))
        .filter(({ m }) => m.label === 'blunder' || m.label === 'mistake')
        .map(({ m, i }) => ({ index: i + 1, tone: m.label === 'blunder' ? 'blunder' : 'mistake' })),
    [moves],
  );

  if (error) return <p className="error-text">{error}</p>;
  if (!game) return <p>Loading the game…</p>;

  const move = current < last ? moves[current] : undefined;
  const fen = move ? move.fenBefore : (moves.at(-1)?.fenAfter ?? 'start');
  const arrows: BoardArrow[] = move
    ? [
        { uci: move.uci, tone: toneFor(move.label) },
        ...(move.bestUci && move.bestUci !== move.uci && move.label !== 'best' ? [{ uci: move.bestUci, tone: 'best' as const }] : []),
      ]
    : [];
  const outcome = resultFor(game.result, game.playerColor);

  // Scoresheet rows: one per move number.
  const rows: { number: number; white?: { move: AnalyzedMove; index: number }; black?: { move: AnalyzedMove; index: number } }[] = [];
  moves.forEach((m, index) => {
    let row = rows.at(-1);
    if (!row || row.number !== m.moveNumber) {
      row = { number: m.moveNumber };
      rows.push(row);
    }
    if (m.color === 'w') row.white = { move: m, index };
    else row.black = { move: m, index };
  });

  return (
    <div className={styles.view}>
      <header className={styles.header}>
        <h1 className={styles.title}>
          {game.white.name} <span className={styles.vs}>vs</span> {game.black.name}
        </h1>
        <p>
          {outcome === 'Drew' ? 'Drawn' : `${outcome}`} as {sideName(game.playerColor)}
          {game.openingName ? ` in the ${game.openingName}` : ''}, {formatDate(game.playedAt)}.
          {game.accuracy !== null ? ` Your accuracy: ${Math.round(game.accuracy)}%.` : ''}
          {game.url ? (
            <>
              {' '}
              <a href={game.url} target="_blank" rel="noreferrer">
                View the original
              </a>
            </>
          ) : null}
        </p>
      </header>

      <EvalField
        whiteWins={whiteWins}
        height={120}
        markers={markers}
        current={current}
        onSelect={setCurrent}
        label="White's win chance through the game. Use the arrow keys to step through the moves."
      />

      <div className={styles.layout}>
        <div className={styles.board}>
          <Board id={`game-${game.id}`} fen={fen} orientation={game.playerColor === 'w' ? 'white' : 'black'} arrows={arrows} />
          <div className={styles.controls}>
            <button type="button" className="quiet" onClick={() => setCurrent(0)} disabled={current === 0}>
              Start
            </button>
            <button type="button" className="quiet" onClick={() => setCurrent((c) => Math.max(0, c - 1))} disabled={current === 0}>
              Back
            </button>
            <button type="button" className="quiet" onClick={() => setCurrent((c) => Math.min(last, c + 1))} disabled={current === last}>
              Forward
            </button>
            <button type="button" className="quiet" onClick={() => setCurrent(last)} disabled={current === last}>
              End
            </button>
          </div>
        </div>

        <div className={styles.side}>
          <div className={styles.detail} aria-live="polite">
            {move ? (
              <>
                <p className={styles.moveTitle}>
                  <span className={`label-${move.label}`}>
                    {moveLabel(move.moveNumber, move.color, move.san)}
                    {GLYPHS[move.label] ?? ''}
                  </span>
                  <span className={styles.labelName}>{move.label === 'best' ? 'Best move' : move.label[0]!.toUpperCase() + move.label.slice(1)}</span>
                </p>
                <p>
                  {sideName(move.color)}&apos;s win chance {Math.round(move.winBefore)}% before, {Math.round(move.winAfter)}% after.
                  {move.bestSan && move.label !== 'best' ? (
                    <>
                      {' '}
                      Best was <strong className={styles.best}>{move.bestSan}</strong>.
                    </>
                  ) : null}
                </p>
                {move.timeLeftBeforeMs !== null && <p className="hint">{formatClock(move.timeLeftBeforeMs)} on the clock before this move.</p>}
              </>
            ) : (
              <p>Final position. Result: {game.result}.</p>
            )}
          </div>

          <ol className={styles.scoresheet} aria-label="Moves" ref={sheet}>
            {rows.map((row) => (
              <li key={row.number} className={styles.row}>
                <span className={styles.number}>{row.number}</span>
                {[row.white, row.black].map((cell, i) =>
                  cell ? (
                    <button
                      key={i}
                      type="button"
                      className={`${styles.move} ${cell.index === current ? styles.active : ''}`}
                      onClick={() => setCurrent(cell.index)}
                      aria-current={cell.index === current ? 'step' : undefined}
                    >
                      {cell.move.san}
                      {GLYPHS[cell.move.label] ? <span className={`label-${cell.move.label}`}>{GLYPHS[cell.move.label]}</span> : null}
                    </button>
                  ) : (
                    <span key={i} />
                  ),
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
