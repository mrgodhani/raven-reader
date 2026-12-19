import type { ReaderPrefs } from '@shared/types'

/** The fixed reading column: a 68-character measure plus the side padding. */
export const FIXED_COLUMN = 'calc(68ch + 5rem)'

/** Inline style for the article, the Listen row and the briefing: one rule for all three. */
export function readerColumnStyle(reader: ReaderPrefs): { fontSize: string; maxWidth?: string } {
  const style: { fontSize: string; maxWidth?: string } = { fontSize: `${reader.fontSize}px` }
  if (reader.width === 'fixed') style.maxWidth = FIXED_COLUMN
  return style
}
