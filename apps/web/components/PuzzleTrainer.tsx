'use client';

import { Chess } from 'chess.js';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { Puzzle } from '@/lib/api';
import { Board } from './Board';
import styles from './PuzzleTrainer.module.css';

type Attempt = { kind: 'idle' } | { kind: 'right'; san: string } | { kind: 'wrong'; san: string } | { kind: 'revealed' };

/** Positions from the player's own games where they went wrong. Find the move the engine wanted. */
export function PuzzleTrainer({ puzzles }: { puzzles: Puzzle[] }) {
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState<Attempt>({ kind: 'idle' });
  const [solved, setSolved] = useState(0);
  const puzzle = puzzles[index];

  const position = useMemo(() => {
    if (!puzzle) return null;
    const chess = new Chess(puzzle.fen);
    if (attempt.kind === 'right' || attempt.kind === 'revealed') {
      chess.move({ from: puzzle.solutionUci.slice(0, 2), to: puzzle.solutionUci.slice(2, 4), promotion: puzzle.solutionUci[4] });
    }
    return chess.fen();
  }, [puzzle, attempt]);

  if (!puzzle || !position) {
    return <p>No puzzles yet. They come from positions where you gave away a winning or equal game.</p>;
  }
  const toMove = puzzle.fen.split(' ')[1] === 'b' ? 'black' : 'white';

  function tryMove(from: string, to: string): boolean {
    if (!puzzle || attempt.kind === 'right' || attempt.kind === 'revealed') return false;
    const chess = new Chess(puzzle.fen);
    let san: string;
    try {
      san = chess.move({ from, to, promotion: 'q' }).san;
    } catch {
      return false;
    }
    const uci = `${from}${to}`;
    if (uci === puzzle.solutionUci.slice(0, 4)) {
      setAttempt({ kind: 'right', san });
      setSolved((n) => n + 1);
      return true;
    }
    setAttempt({ kind: 'wrong', san });
    return false;
  }

  function next() {
    setIndex((i) => (i + 1) % puzzles.length);
    setAttempt({ kind: 'idle' });
  }

  return (
    <div className={styles.trainer}>
      <div className={styles.board}>
        <Board
          id={`puzzle-${puzzle.id}`}
          fen={position}
          orientation={toMove}
          onMove={tryMove}
          arrows={attempt.kind === 'revealed' ? [{ uci: puzzle.solutionUci, tone: 'best' }] : []}
        />
      </div>
      <div className={styles.panel}>
        <p className="hint">
          Puzzle {index + 1} of {puzzles.length}
          {solved > 0 ? `, ${solved} solved` : ''}
        </p>
        <h3>{toMove === 'white' ? 'White' : 'Black'} to move. Find the best move.</h3>
        <p>
          In the game you played <strong className="label-blunder">{puzzle.playedSan}</strong> here and your win chance fell from{' '}
          {Math.round(puzzle.winBefore)}% to {Math.round(puzzle.winAfterPlayed)}%.
          {puzzle.theme === 'missed-chance' ? ' Your opponent had just made a mistake.' : ''}
        </p>
        <p aria-live="polite" className={styles.feedback}>
          {attempt.kind === 'right' && <span className={styles.right}>{attempt.san} is the move.</span>}
          {attempt.kind === 'wrong' && <span className="label-mistake">{attempt.san} is not it. Try again.</span>}
          {attempt.kind === 'revealed' && (
            <span>
              The move was <span className={styles.right}>{puzzle.solutionSan}</span>.
            </span>
          )}
        </p>
        <div className={styles.actions}>
          {attempt.kind === 'right' || attempt.kind === 'revealed' ? (
            <button type="button" onClick={next}>
              Next puzzle
            </button>
          ) : (
            <button type="button" className="quiet" onClick={() => setAttempt({ kind: 'revealed' })}>
              Show the answer
            </button>
          )}
          <Link href={`/game/${puzzle.gameId}?ply=${puzzle.ply}`}>Open the game</Link>
        </div>
      </div>
    </div>
  );
}
