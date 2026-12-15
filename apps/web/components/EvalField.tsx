'use client';

import { useId, useState, type KeyboardEvent } from 'react';
import styles from './EvalField.module.css';

export interface FieldMarker {
  /** Index into `whiteWins` of the position the marker points at. */
  index: number;
  tone: 'blunder' | 'mistake' | 'best';
  label?: string;
}

interface EvalFieldProps {
  /** White's win chance at every position, 0 to 100, starting position first. */
  whiteWins: number[];
  height?: number;
  markers?: FieldMarker[];
  /** Highlighted position, for the game viewer. */
  current?: number;
  onSelect?: (index: number) => void;
  /** Draws in from left to right once, for the landing page. */
  animate?: boolean;
  /** Names the two sides inside the field, for readers who have never seen one. */
  showSides?: boolean;
  label: string;
}

const WIDTH = 1000;

/**
 * The win-chance graph every analysis board shows: White's chance fills the field
 * from the bottom, Black's from the top, and the boundary is the game.
 */
export function EvalField({ whiteWins, height = 160, markers = [], current, onSelect, animate = false, showSides = false, label }: EvalFieldProps) {
  const clipId = useId();
  const [hover, setHover] = useState<number | null>(null);
  const count = whiteWins.length;
  if (count < 2) return null;

  const x = (i: number) => (i / (count - 1)) * WIDTH;
  const y = (w: number) => height * (1 - Math.min(100, Math.max(0, w)) / 100);
  const line = whiteWins.map((w, i) => `${x(i).toFixed(1)},${y(w).toFixed(1)}`).join(' ');
  const whiteArea = `0,${height} ${line} ${WIDTH},${height}`;

  const indexFromEvent = (clientX: number, rect: DOMRect) =>
    Math.round(((clientX - rect.left) / rect.width) * (count - 1));

  const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!onSelect || current === undefined) return;
    if (event.key === 'ArrowLeft') onSelect(Math.max(0, current - 1));
    if (event.key === 'ArrowRight') onSelect(Math.min(count - 1, current + 1));
  };

  const shown = hover ?? current;

  return (
    <figure className={styles.figure} style={{ ['--field-height' as string]: `${height}px` }}>
      {showSides && (
        <>
          <span className={`${styles.side} ${styles.sideBlack}`} aria-hidden="true">
            Black&apos;s chances
          </span>
          <span className={`${styles.side} ${styles.sideWhite}`} aria-hidden="true">
            White&apos;s chances
          </span>
        </>
      )}
      <svg
        className={`${styles.field} ${animate ? styles.animate : ''}`}
        viewBox={`0 0 ${WIDTH} ${height}`}
        preserveAspectRatio="none"
        role={onSelect ? 'slider' : 'img'}
        aria-label={label}
        aria-valuemin={onSelect ? 0 : undefined}
        aria-valuemax={onSelect ? count - 1 : undefined}
        aria-valuenow={onSelect ? current : undefined}
        tabIndex={onSelect ? 0 : undefined}
        onKeyDown={onKey}
        onMouseMove={onSelect ? (e) => setHover(indexFromEvent(e.clientX, e.currentTarget.getBoundingClientRect())) : undefined}
        onMouseLeave={onSelect ? () => setHover(null) : undefined}
        onClick={onSelect ? (e) => onSelect(indexFromEvent(e.clientX, e.currentTarget.getBoundingClientRect())) : undefined}
        style={{ height, cursor: onSelect ? 'pointer' : undefined }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect className={animate ? styles.reveal : undefined} x="0" y="0" width={WIDTH} height={height} />
          </clipPath>
        </defs>
        <rect x="0" y="0" width={WIDTH} height={height} fill="var(--black)" />
        <g clipPath={`url(#${clipId})`}>
          <polygon points={whiteArea} fill="var(--white)" />
        </g>
        <line x1="0" x2={WIDTH} y1={height / 2} y2={height / 2} className={styles.midline} vectorEffect="non-scaling-stroke" />
        {shown !== undefined && (
          <line x1={x(shown)} x2={x(shown)} y1="0" y2={height} className={styles.cursor} vectorEffect="non-scaling-stroke" />
        )}
        {markers.map((marker) => (
          <line
            key={`${marker.index}-${marker.tone}`}
            x1={x(marker.index)}
            x2={x(marker.index)}
            y1="0"
            y2={height}
            className={styles[`marker-${marker.tone}`]}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {markers.some((m) => m.label) && (
        <figcaption className={styles.captions}>
          {markers
            .filter((m) => m.label)
            .map((marker) => (
              <span
                key={`${marker.index}-label`}
                className={`${styles.caption} ${styles[`caption-${marker.tone}`]}`}
                style={{ left: `${(marker.index / (count - 1)) * 100}%` }}
              >
                {marker.label}
              </span>
            ))}
        </figcaption>
      )}
    </figure>
  );
}
