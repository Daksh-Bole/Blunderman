/**
 * A small PGN reader. It keeps each move's own comment, so clock and eval
 * annotations stay attached to the right move even when a position repeats.
 */

import type { Evaluation } from './eval.js';

export interface PgnMoveToken {
  san: string;
  comment: string | null;
  nags: number[];
}

export interface PgnRecord {
  headers: Record<string, string>;
  moves: PgnMoveToken[];
  result: string | null;
}

export class PgnError extends Error {
  constructor(
    message: string,
    readonly ply?: number,
  ) {
    super(message);
    this.name = 'PgnError';
  }
}

const RESULTS = new Set(['1-0', '0-1', '1/2-1/2', '*']);
const HEADER_LINE = /^\s*\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/;
const ANNOTATION_NAGS: Record<string, number> = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 };

/** Splits a file that may hold several games into one string per game. */
export function splitPgn(text: string): string[] {
  const games: string[] = [];
  let current: string[] = [];
  let sawMovetext = false;
  for (const line of text.split(/\r?\n/)) {
    const isHeader = HEADER_LINE.test(line);
    if (isHeader && sawMovetext) {
      games.push(current.join('\n'));
      current = [];
      sawMovetext = false;
    }
    if (!isHeader && line.trim() !== '') sawMovetext = true;
    current.push(line);
  }
  if (current.some((line) => line.trim() !== '')) games.push(current.join('\n'));
  return games.map((game) => game.trim()).filter((game) => game.length > 0);
}

function skipVariation(source: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '{') {
      const end = source.indexOf('}', i + 1);
      i = end === -1 ? source.length : end + 1;
      continue;
    }
    if (ch === ';') {
      const end = source.indexOf('\n', i);
      i = end === -1 ? source.length : end + 1;
      continue;
    }
    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return i;
}

function tokenizeMovetext(source: string): { moves: PgnMoveToken[]; result: string | null } {
  const moves: PgnMoveToken[] = [];
  let result: string | null = null;
  const attachComment = (text: string) => {
    const last = moves.at(-1);
    if (!last || text === '') return;
    last.comment = last.comment ? `${last.comment} ${text}` : text;
  };

  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '{') {
      const end = source.indexOf('}', i + 1);
      const stop = end === -1 ? source.length : end;
      attachComment(source.slice(i + 1, stop).trim());
      i = stop + 1;
      continue;
    }
    if (ch === ';') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? source.length : end;
      attachComment(source.slice(i + 1, stop).trim());
      i = stop;
      continue;
    }
    if (ch === '(') {
      i = skipVariation(source, i);
      continue;
    }
    if (ch === ')') {
      i++;
      continue;
    }
    if (ch === '$') {
      let j = i + 1;
      while (j < source.length && /\d/.test(source[j]!)) j++;
      moves.at(-1)?.nags.push(Number(source.slice(i + 1, j)));
      i = j;
      continue;
    }

    let j = i;
    while (j < source.length && !/[\s{}();$]/.test(source[j]!)) j++;
    let word = source.slice(i, j);
    i = j;

    if (RESULTS.has(word)) {
      result = word;
      continue;
    }
    const numbered = /^(\d+)(\.+)(.*)$/.exec(word);
    if (numbered) {
      word = numbered[3]!;
      if (word === '') continue;
      if (RESULTS.has(word)) {
        result = word;
        continue;
      }
    }
    if (/^\d+$/.test(word)) continue;

    const nags: number[] = [];
    const glyph = /^(.*?)([!?]{1,2})$/.exec(word);
    if (glyph) {
      word = glyph[1]!;
      const nag = ANNOTATION_NAGS[glyph[2]!];
      if (nag !== undefined) nags.push(nag);
    }
    word = word.replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O');
    if (word === '') continue;
    if (word === '--' || word === 'Z0') throw new PgnError('Null moves are not supported', moves.length + 1);
    moves.push({ san: word, comment: null, nags });
  }
  return { moves, result };
}

/** Reads one game: headers, moves with their comments, and the result. */
export function readPgn(text: string): PgnRecord {
  const headers: Record<string, string> = {};
  const movetextLines: string[] = [];
  let inHeaders = true;
  for (const line of text.split(/\r?\n/)) {
    const header = inHeaders ? HEADER_LINE.exec(line) : null;
    if (header) {
      headers[header[1]!] = header[2]!.replace(/\\(["\\])/g, '$1');
      continue;
    }
    if (line.trim() !== '' && !line.trimStart().startsWith('%')) inHeaders = false;
    if (!inHeaders) movetextLines.push(line);
  }
  const { moves, result } = tokenizeMovetext(movetextLines.join('\n'));
  return { headers, moves, result: result ?? headers.Result ?? null };
}

const CLOCK = /\[%clk\s+(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/;
const EVAL = /\[%eval\s+(#?)(-?\d+(?:\.\d+)?)(?:,\d+)?\]/;

/** Remaining clock time in milliseconds from a `[%clk h:mm:ss]` annotation. */
export function parseClockComment(comment: string | null): number | null {
  if (!comment) return null;
  const match = CLOCK.exec(comment);
  if (!match) return null;
  const [, hours, minutes, seconds] = match;
  return Math.round((Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000);
}

/** An evaluation from a `[%eval 0.35]` or `[%eval #-3]` annotation, from White's point of view. */
export function parseEvalComment(comment: string | null): Evaluation | null {
  if (!comment) return null;
  const match = EVAL.exec(comment);
  if (!match) return null;
  const [, isMate, value] = match;
  if (isMate) return { cp: null, mate: Number(value) };
  return { cp: Math.round(Number(value) * 100), mate: null };
}

export interface TimeControl {
  /** Starting time in seconds. */
  initial: number;
  /** Seconds added per move. */
  increment: number;
}

/** Parses "180+2", "600" or "300+0". Daily and correspondence formats return null. */
export function parseTimeControl(value: string | undefined | null): TimeControl | null {
  if (!value) return null;
  const match = /^(\d+)(?:\+(\d+))?$/.exec(value.trim());
  if (!match) return null;
  return { initial: Number(match[1]), increment: Number(match[2] ?? 0) };
}
