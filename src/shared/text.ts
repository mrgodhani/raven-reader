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
