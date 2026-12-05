// Reads the Catch-up briefing the model writes into a tree of plain strings and item numbers.
// The model's output is untrusted, and this is the only thing between it and the screen: every
// character is literal text except topic lines, point lines, citation groups and **bold** pairs.
// It never produces markup, never interprets a link, tag or entity, and no input makes it throw.
// Every scan is a single forward pass (no backtracking regex), so a huge line stays fast.
import type { DigestItem } from './digest'

export interface DigestPart {
  text: string
  bold?: true
}

export interface DigestPoint {
  parts: DigestPart[]
  /** Item numbers, in first-cited order, de-duplicated, each between 1 and the item count. */
  cites: number[]
}

/** A topic with its points, or a line that isn't the format, as text; in document order. */
export type DigestBlock =
  { type: 'topic'; title: string; points: DigestPoint[] } | { type: 'text'; parts: DigestPart[] }

export interface DigestTree {
  blocks: DigestBlock[]
  /** While streaming: the unfinished last line, raw and unparsed, shown as plain text. */
  tail: string
}

type TopicBlock = Extract<DigestBlock, { type: 'topic' }>

/**
 * Characters a citation's leftover space must not stand before ("rose [3]." → "rose."): Latin,
 * CJK full-width and Arabic closing punctuation, and a closing parenthesis.
 */
const CLOSING = new Set('.,;:!?)。，、；：！？）،؛؟')

const BULLETS = ['- ', '* ', '• ']

/** A usable item count: a whole number, or 0 for anything else, so no citation is kept. */
function itemLimit(itemCount: number): number {
  return typeof itemCount === 'number' && Number.isFinite(itemCount) ? Math.floor(itemCount) : 0
}

function isDigit(s: string, i: number): boolean {
  const c = s.charCodeAt(i)
  return c >= 48 && c <= 57
}

/**
 * A citation group starting at the `[` at `open`: `[n]` or `[n, m, …]`, where each n is digits
 * (with an optional decimal part, so a non-integer can be recognised and dropped) and spaces are
 * allowed only around commas. Returns the index after its `]` and the numbers as written.
 */
function readGroup(s: string, open: number): { end: number; numbers: string[] } | null {
  const numbers: string[] = []
  let i = open + 1
  for (;;) {
    const start = i
    while (isDigit(s, i)) i++
    if (i === start) return null
    if (s[i] === '.') {
      const fraction = ++i
      while (isDigit(s, i)) i++
      if (i === fraction) return null
    }
    numbers.push(s.slice(start, i))
    if (s[i] === ']') return { end: i + 1, numbers }
    while (s[i] === ' ') i++
    if (s[i] !== ',') return null
    i++
    while (s[i] === ' ') i++
  }
}

/** The item number a citation names; null for 0, a leading zero, a fraction or past the limit. */
function citedNumber(written: string, limit: number): number | null {
  if (written.length > 15 || written[0] === '0' || written.includes('.')) return null
  const n = Number(written)
  return n >= 1 && n <= limit ? n : null
}

/** Drops trailing whitespace from the text gathered so far. */
function trimGathered(out: string[]): void {
  while (out.length > 0) {
    const trimmed = out[out.length - 1].trimEnd()
    if (trimmed !== '') {
      out[out.length - 1] = trimmed
      return
    }
    out.pop()
  }
}

/**
 * Removes every citation group from `s`, adding the numbers it keeps to `cites` (when given). A
 * group followed by closing punctuation or the end takes the space before it with it, so only a
 * space a citation left behind goes; one the model wrote before "?" (as French does) stays.
 */
function removeCitations(s: string, limit: number, cites: number[] | null): string {
  const seen = new Set(cites)
  const out: string[] = []
  let start = 0
  let from = 0
  for (;;) {
    const open = s.indexOf('[', from)
    if (open < 0) break
    const group = readGroup(s, open)
    if (group === null) {
      from = open + 1
      continue
    }
    if (open > start) out.push(s.slice(start, open))
    if (cites !== null) {
      for (const written of group.numbers) {
        const n = citedNumber(written, limit)
        if (n !== null && !seen.has(n)) {
          seen.add(n)
          cites.push(n)
        }
      }
    }
    start = from = group.end
    if (start >= s.length || CLOSING.has(s[start])) trimGathered(out)
  }
  if (start < s.length) out.push(s.slice(start))
  return out.join('')
}

/** Collapses runs of whitespace to one space and trims. A lone no-break space is kept. */
function tidy(s: string): string {
  return s.replace(/\s{2,}/g, ' ').trim()
}

/** Splits `s` into plain and bold parts. A `**` with no partner, or around blank text, stays. */
function toParts(s: string): DigestPart[] {
  const parts: DigestPart[] = []
  const add = (text: string, bold: boolean): void => {
    if (text === '') return
    const last = parts[parts.length - 1]
    if (last !== undefined && (last.bold === true) === bold) last.text += text
    else parts.push(bold ? { text, bold: true } : { text })
  }
  let start = 0
  let from = 0
  for (;;) {
    const open = s.indexOf('**', from)
    if (open < 0) break
    const close = s.indexOf('**', open + 2)
    if (close < 0) break
    const inner = s.slice(open + 2, close)
    if (inner.trim() === '') {
      // Not a pair: this `**` is literal, and the next one may still open a pair.
      from = open + 2
      continue
    }
    add(s.slice(start, open), false)
    add(inner, true)
    start = from = close + 2
  }
  add(s.slice(start), false)
  return parts
}

function plainText(parts: DigestPart[]): string {
  return parts.map((part) => part.text).join('')
}

/** The title of a `## ` topic line (up to three leading spaces), or null for any other line. */
function topicTitle(line: string): string | null {
  let k = 0
  while (k < 3 && line[k] === ' ') k++
  if (!line.startsWith('## ', k)) return null
  const rest = line.slice(k + 3)
  if (rest.trim() === '') return null
  return tidy(plainText(toParts(tidy(removeCitations(rest, 0, null)))))
}

/** The text after a `- `, `* ` or `• ` bullet (after any leading spaces), or null. */
function bulletText(line: string): string | null {
  let k = 0
  while (line[k] === ' ') k++
  if (!BULLETS.some((bullet) => line.startsWith(bullet, k))) return null
  const rest = line.slice(k + 2)
  return rest.trim() === '' ? null : rest
}

/**
 * Parses the model's briefing. Unless `complete`, the text after the last newline is returned as
 * `tail` and not parsed, so a half-written line never shows as structure while it streams; lines
 * once parsed never change, and blocks are only ever added at the end.
 */
export function parseDigest(
  text: string,
  itemCount: number,
  opts?: { complete?: boolean }
): DigestTree {
  const source = typeof text === 'string' ? text.replace(/\r\n?/g, '\n') : ''
  const limit = itemLimit(itemCount)
  let body = source
  let tail = ''
  if (opts?.complete !== true) {
    const lastBreak = source.lastIndexOf('\n')
    tail = source.slice(lastBreak + 1)
    body = lastBreak < 0 ? '' : source.slice(0, lastBreak)
  }

  const blocks: DigestBlock[] = []
  // The topic that a point goes into; a text line ends it, so blocks stay in document order.
  let topic: TopicBlock | null = null
  for (const line of body.split('\n')) {
    if (line.trim() === '') continue

    const title = topicTitle(line)
    if (title !== null) {
      topic = { type: 'topic', title, points: [] }
      blocks.push(topic)
      continue
    }

    const bullet = bulletText(line)
    if (bullet !== null) {
      const cites: number[] = []
      const parts = toParts(tidy(removeCitations(bullet, limit, cites)))
      // Nothing left to show or link (say "- [99]"): treated like a blank line.
      if (parts.length === 0 && cites.length === 0) continue
      if (topic === null) {
        topic = { type: 'topic', title: '', points: [] }
        blocks.push(topic)
      }
      topic.points.push({ parts, cites })
      continue
    }

    blocks.push({ type: 'text', parts: toParts(line.trim()) })
    topic = null
  }
  return { blocks, tail }
}

/** Every item number some point cites, once each, ascending. */
export function cited(tree: DigestTree): number[] {
  const numbers = new Set<number>()
  for (const block of tree.blocks) {
    if (block.type !== 'topic') continue
    for (const point of block.points) for (const n of point.cites) numbers.add(n)
  }
  return [...numbers].sort((a, b) => a - b)
}

/** The item numbers 1…itemCount that no point cites, ascending. */
export function uncovered(tree: DigestTree, itemCount: number): number[] {
  const covered = new Set(cited(tree))
  const limit = itemLimit(itemCount)
  const numbers: number[] = []
  for (let n = 1; n <= limit; n++) if (!covered.has(n)) numbers.push(n)
  return numbers
}

/**
 * The briefing as plain text, for Copy: blocks separated by a blank line, a topic's title on its
 * own line, then each point as "- text (title; title)" with the titles of the items it cites. Text
 * blocks and an unfinished tail are paragraphs. No bold markers, links or ids.
 */
export function digestPlainText(
  tree: DigestTree,
  items: Pick<DigestItem, 'n' | 'title'>[]
): string {
  const titles = new Map<number, string>()
  for (const item of items) {
    const title = tidy(item.title.replace(/\s/g, ' '))
    if (title !== '' && !titles.has(item.n)) titles.set(item.n, title)
  }

  const paragraphs: string[] = []
  for (const block of tree.blocks) {
    if (block.type === 'text') {
      paragraphs.push(plainText(block.parts))
      continue
    }
    const lines = block.title === '' ? [] : [block.title]
    for (const point of block.points) {
      const sources = point.cites.flatMap((n) => titles.get(n) ?? [])
      const line = ['-', tidy(plainText(point.parts))]
      if (sources.length > 0) line.push(`(${sources.join('; ')})`)
      lines.push(line.filter((piece) => piece !== '').join(' '))
    }
    if (lines.length > 0) paragraphs.push(lines.join('\n'))
  }
  const tail = tree.tail.trim()
  if (tail !== '') paragraphs.push(tail)
  return paragraphs.join('\n\n')
}
