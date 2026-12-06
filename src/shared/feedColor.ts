// The tile colour a feed gets when it has no favicon. Shared so sync accounts colour new feeds
// by the same rule Local uses.
export const FEED_COLORS = [
  '#B4462E',
  '#2F5D8A',
  '#7A6A3A',
  '#3F6E4E',
  '#4A4F7A',
  '#8A3A6A',
  '#2E7D7A',
  '#9A5B2C'
]

/** Stable per seed (a host name). */
export function colorFor(seed: string): string {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return FEED_COLORS[h % FEED_COLORS.length]
}
