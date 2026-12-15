/**
 * Opening names come in two styles: Lichess writes "Sicilian Defense: Najdorf Variation",
 * Chess.com links to slugs like "Sicilian-Defense-Open-Najdorf-Variation-6.Bg5".
 * The report groups games by opening family, the part before the variation.
 */

const FAMILY_ENDINGS = ['Defense', 'Defence', 'Game', 'Opening', 'Gambit', 'Attack', 'System', 'Countergambit'];

// Slugs drop apostrophes and turn every hyphen into a word break; put the common ones back.
const SLUG_FIXES: [RegExp, string][] = [
  [/\b(King|Queen|Bishop|Alekhine|Petrov|Owen)s\b/g, "$1's"],
  [/\bCaro Kann\b/g, 'Caro-Kann'],
  [/\bNimzo (Indian|Larsen)\b/g, 'Nimzo-$1'],
  [/\bNimzowitsch Larsen\b/g, 'Nimzowitsch-Larsen'],
  [/\bBogo Indian\b/g, 'Bogo-Indian'],
  [/\bGrunfeld\b/g, 'Grünfeld'],
];

/** Turns a Chess.com opening URL or slug into a readable name. */
export function openingNameFromChessComUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  let slug = url.split('/openings/')[1] ?? url.split('/').at(-1);
  if (!slug) return null;
  // Moves after the name: "...-Variation-6.Bg5" or "Old-Benoni-Defense...3.c4-d6-g6".
  slug = decodeURIComponent(slug).replace(/(\.\.\.|-)\d+\..*$/, '');
  const words = slug.split('-').filter((word) => word !== '' && !/^\d+\.{1,3}/.test(word) && !/^\d+$/.test(word));
  if (words.length === 0) return null;
  return SLUG_FIXES.reduce((name, [pattern, replacement]) => name.replace(pattern, replacement), words.join(' '));
}

/** "Sicilian Defense: Najdorf Variation" becomes "Sicilian Defense". */
export function openingFamily(name: string | null | undefined): string {
  if (!name) return 'Unknown opening';
  const trimmed = name.trim();
  if (trimmed.includes(':')) return trimmed.split(':')[0]!.trim();
  const words = trimmed.split(/\s+/);
  const endIndex = words.findIndex((word) => FAMILY_ENDINGS.includes(word.replace(/[,.]/g, '')));
  if (endIndex >= 0) return words.slice(0, endIndex + 1).join(' ').replace(/,$/, '');
  return trimmed.split(',')[0]!.trim();
}
