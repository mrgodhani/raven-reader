// Reads the article summary the model writes into a tree of plain and **bold** runs.
// The model's output is untrusted, and this is the only thing between it and the screen: every
// character is literal text except point lines and **bold** pairs. Headings, links, images, code
// fences, HTML tags and entities are shown as written; nothing is interpreted, it never produces
// markup, and no input makes it throw. Each line is read in a single forward pass (no backtracking
// regex), so a huge line stays fast.
//
// Every point line goes to `points` and every other non-empty line to `lead`, one entry per line,
// and the screen shows the lead and then the points. A line the model writes after its points (the
// prompt forbids closing remarks) therefore shows at the end of the lead, not after the points.
import { inlineParts, inlinePlainText, type InlinePart } from './inline'

export interface SummaryTree {
  /** Lead paragraphs, in order. */
  lead: InlinePart[][]
  /** Key points, in order. */
  points: InlinePart[][]
  /** While streaming: the unfinished last line, raw and unparsed, shown as plain text. */
  tail: string
}

const BULLETS = ['- ', '* ', '• ']

/** The text after a `- `, `* ` or `• ` bullet (after any leading whitespace), or null. */
function bulletText(line: string): string | null {
  const start = line.trimStart()
  return BULLETS.some((bullet) => start.startsWith(bullet)) ? start.slice(2) : null
}

/**
 * Parses the model's summary. Unless `final`, the text after the last line break is returned as
 * `tail` and not parsed, so a half-written line never shows as structure while it streams; lines
 * once parsed never change, and entries are only ever added at the end.
 */
export function parseSummary(text: string, options?: { final?: boolean }): SummaryTree {
  const source = typeof text === 'string' ? text.replace(/\r\n?/g, '\n') : ''
  let body = source
  let tail = ''
  if (options?.final !== true) {
    const lastBreak = source.lastIndexOf('\n')
    tail = source.slice(lastBreak + 1)
    body = lastBreak < 0 ? '' : source.slice(0, lastBreak)
  }

  const lead: InlinePart[][] = []
  const points: InlinePart[][] = []
  for (const line of body.split('\n')) {
    const bullet = bulletText(line)
    if (bullet !== null) {
      const rest = bullet.trim()
      // An empty point ("- ") is treated like a blank line.
      if (rest !== '') points.push(inlineParts(rest))
      continue
    }
    const paragraph = line.trim()
    if (paragraph !== '') lead.push(inlineParts(paragraph))
  }
  return { lead, points, tail }
}

/**
 * The summary as plain text, for Copy: lead paragraphs separated by a blank line, a blank line,
 * then each point as "- text" on its own line. An unfinished tail is a last paragraph. No bold
 * markers, and no trailing whitespace.
 */
export function summaryPlainText(tree: SummaryTree): string {
  const sections = tree.lead.map((paragraph) => inlinePlainText(paragraph).trim())
  const points = tree.points
    .map((point) => inlinePlainText(point).trim())
    .filter((point) => point !== '')
    .map((point) => `- ${point}`)
  if (points.length > 0) sections.push(points.join('\n'))
  sections.push(tree.tail.trim())
  return sections.filter((section) => section !== '').join('\n\n')
}
