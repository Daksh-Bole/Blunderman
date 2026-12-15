import type { Color, GameResult } from './api';

export const percent = (fraction: number | null | undefined, digits = 0) =>
  fraction === null || fraction === undefined ? '–' : `${(fraction * 100).toFixed(digits)}%`;

export const points = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined ? '–' : `${value.toFixed(digits)}%`;

export const sideName = (color: Color) => (color === 'w' ? 'White' : 'Black');

export function resultFor(result: GameResult, color: Color): 'Won' | 'Lost' | 'Drew' | 'Unfinished' {
  if (result === '1/2-1/2') return 'Drew';
  if (result === '*') return 'Unfinished';
  return (result === '1-0') === (color === 'w') ? 'Won' : 'Lost';
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const formatDate = (iso: string | null | undefined) => (iso ? dateFormat.format(new Date(iso)) : '–');

export function formatClock(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '–';
  const seconds = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(seconds / 60);
  return `${m}:${String(seconds % 60).padStart(2, '0')}`;
}

/** "23... Qd2" for Black's 23rd move, "23. Qd2" for White's. */
export const moveLabel = (moveNumber: number, color: Color, san: string) => `${moveNumber}${color === 'w' ? '.' : '...'} ${san}`;

export const platformName = (platform: string) =>
  platform === 'chesscom' ? 'Chess.com' : platform === 'lichess' ? 'Lichess' : 'Sample data';

export const GLYPHS: Record<string, string> = { blunder: '??', mistake: '?', inaccuracy: '?!' };
