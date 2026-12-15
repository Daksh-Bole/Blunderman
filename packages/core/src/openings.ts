/**
 * Opening names come in two styles: Lichess writes "Sicilian Defense: Najdorf Variation",
 * Chess.com links to slugs like "Sicilian-Defense-Open-Najdorf-Variation-6.Bg5".
 * The report groups games by opening family, the part before the variation.
 */

const FAMILY_ENDINGS = ['Defense', 'Defence', 'Game', 'Opening', 'Gambit', 'Attack', 'System', 'Countergambit'];

/** Turns a Chess.com opening URL or slug into a readable name. */
export function openingNameFromChessComUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const slug = url.split('/openings/')[1] ?? url.split('/').at(-1);
  if (!slug) return null;
  const words = decodeURIComponent(slug)
    .split('-')
    .filter((word) => word !== '' && !/^\d+\.{1,3}/.test(word) && !/^\d+$/.test(word));
  return words.length > 0 ? words.join(' ') : null;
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
