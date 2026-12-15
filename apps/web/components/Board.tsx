'use client';

import { Chessboard } from 'react-chessboard';
import type { CSSProperties } from 'react';

export type ArrowTone = 'blunder' | 'mistake' | 'inaccuracy' | 'played' | 'best';

export interface BoardArrow {
  uci: string;
  tone: ArrowTone;
}

const ARROW_COLORS: Record<ArrowTone, string> = {
  blunder: 'rgba(214, 47, 60, 0.9)',
  mistake: 'rgba(196, 95, 0, 0.9)',
  inaccuracy: 'rgba(125, 115, 0, 0.85)',
  played: 'rgba(43, 107, 224, 0.75)',
  best: 'rgba(31, 127, 85, 0.9)',
};

interface BoardProps {
  fen: string;
  id: string;
  orientation?: 'white' | 'black';
  arrows?: BoardArrow[];
  /** Return true to accept the move. Leave out for a board that cannot be moved. */
  onMove?: (from: string, to: string) => boolean;
  onSquareClick?: (square: string) => void;
  squareStyles?: Record<string, CSSProperties>;
  showNotation?: boolean;
}

export function Board({ fen, id, orientation = 'white', arrows = [], onMove, onSquareClick, squareStyles, showNotation = true }: BoardProps) {
  return (
    <Chessboard
      options={{
        id,
        position: fen,
        boardOrientation: orientation,
        arrows: arrows
          .filter((a) => a.uci.length >= 4)
          .map((a) => ({ startSquare: a.uci.slice(0, 2), endSquare: a.uci.slice(2, 4), color: ARROW_COLORS[a.tone] })),
        allowDragging: Boolean(onMove),
        allowDrawingArrows: false,
        onPieceDrop: onMove ? ({ sourceSquare, targetSquare }) => (targetSquare ? onMove(sourceSquare, targetSquare) : false) : undefined,
        onSquareClick: onSquareClick ? ({ square }) => onSquareClick(square) : undefined,
        darkSquareStyle: { backgroundColor: 'var(--square-dark)' },
        lightSquareStyle: { backgroundColor: 'var(--square-light)' },
        darkSquareNotationStyle: { color: 'var(--square-light)', fontWeight: 600 },
        lightSquareNotationStyle: { color: 'var(--square-dark)', fontWeight: 600 },
        squareStyles: squareStyles ?? {},
        animationDurationInMs: 160,
        showNotation,
        boardStyle: { borderRadius: 0 },
      }}
    />
  );
}

/** Arrow tone for a move the player made, by how much it cost. */
export function toneFor(label: string): ArrowTone {
  if (label === 'blunder' || label === 'mistake' || label === 'inaccuracy') return label;
  return 'played';
}
