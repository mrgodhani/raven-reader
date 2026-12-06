/** Lower-cases and strips accents, so "Café" and "cafe" compare equal. */
export function normalizeText(input: string): string {
  return input.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/**
 * A search word the way the full-text index stores text. The index's `remove_diacritics` folds
 * accents on Latin letters only, so a word is folded the same way: marks that follow a Latin
 * letter go, and marks of other scripts (the breve of й, the voiced mark of が) stay.
 */
export function foldForIndex(input: string): string {
  return input
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
}

/**
 * Whitespace collapsed and the text cut on a word boundary near `max`, with an ellipsis when cut.
 * Local's feed parser and the sync engine make summaries and titles with it.
 */
export function clipText(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  const cut = flat.slice(0, max)
  return `${cut.slice(0, cut.lastIndexOf(' ') > max * 0.6 ? cut.lastIndexOf(' ') : max).trimEnd()}…`
}
