/**
 * Article text for narration: the title, then the body with everything that cannot be read aloud
 * (code, tables, images, figures and their captions) taken out, cut to what one narration may hold.
 *
 * Pure and total: it builds no DOM and never throws. The body comes from `articleText`.
 */
import { articleText } from './articleText'
import { NARRATION_MAX_CHARS } from './narration'

/** Elements dropped with everything inside them. Block ones also end the paragraph around them. */
const DROP_BLOCK = new Set(['pre', 'table', 'figure', 'figcaption', 'caption', 'picture', 'math'])
const DROP_INLINE = new Set(['code', 'kbd', 'samp', 'var', 'audio', 'video', 'canvas'])
/** Void elements: only the tag itself goes. */
const DROP_VOID = new Set(['img', 'source', 'embed'])

const TAG_START = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)(?=[\s/>])/g

function isDropped(name: string): boolean {
  return DROP_BLOCK.has(name) || DROP_INLINE.has(name) || DROP_VOID.has(name)
}

/** The end of the tag that starts at `lt`: past its `>`, or the end of the input. */
function afterTag(s: string, lt: number): number {
  const gt = s.indexOf('>', lt)
  return gt < 0 ? s.length : gt + 1
}

/** Removes the elements that are not read aloud, one forward pass plus one scan per element. */
function stripUnreadable(html: string): string {
  const out: string[] = []
  let from = 0
  let lt = html.indexOf('<')
  while (lt >= 0) {
    TAG_START.lastIndex = lt
    const m = TAG_START.exec(html)
    if (m === null || m.index !== lt || m[1] === '/' || !isDropped(m[2].toLowerCase())) {
      lt = html.indexOf('<', lt + 1)
      continue
    }
    const name = m[2].toLowerCase()
    let end = afterTag(html, lt)
    const selfClosing = html.charCodeAt(end - 2) === 47
    if (!DROP_VOID.has(name) && !selfClosing) {
      // Skip to the matching close tag, counting nested elements of the same name.
      const same = new RegExp(`<(/?)${name}(?=[\\s/>])`, 'gi')
      same.lastIndex = end
      let depth = 1
      let hit: RegExpExecArray | null
      end = html.length
      while ((hit = same.exec(html)) !== null) {
        const tagEnd = afterTag(html, hit.index)
        if (hit[1] === '/') depth--
        else if (html.charCodeAt(tagEnd - 2) !== 47) depth++
        if (depth === 0) {
          end = tagEnd
          break
        }
        same.lastIndex = tagEnd
      }
    }
    out.push(html.slice(from, lt), DROP_BLOCK.has(name) ? '<p></p>' : ' ')
    from = end
    lt = html.indexOf('<', end)
  }
  out.push(html.slice(from))
  return out.join('')
}

const SENTENCE_END = /(?:[.!?…]["')\]”’»]*(?=\s|$)|[。！？｡])/g

/** Cuts `text` to at most `max` characters at the last sentence end, else the last word. */
function cutAt(text: string, max: number): string {
  if (max <= 0) return ''
  if (text.length <= max) return text
  let limit = max
  // Never split a surrogate pair.
  const last = text.charCodeAt(limit - 1)
  if (last >= 0xd800 && last <= 0xdbff) limit--
  const head = text.slice(0, limit)
  let end = -1
  SENTENCE_END.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = SENTENCE_END.exec(head)) !== null) end = m.index + m[0].length
  if (end > 0) return head.slice(0, end).trimEnd()
  const space = head.search(/\s\S*$/)
  if (space > 0) return head.slice(0, space).trimEnd()
  return head
}

/** The text to narrate, or `null` when the article has nothing readable. */
export function narrationText(
  title: string,
  html: string
): { text: string; truncated: boolean } | null {
  try {
    const body = articleText(stripUnreadable(typeof html === 'string' ? html : ''))
    if (body.trim() === '') return null
    const head = (typeof title === 'string' ? title : '').replace(/\s+/g, ' ').trim()
    const paragraphs = body.split(/\n{2,}/).filter((p) => p.trim() !== '')
    const all = head === '' ? paragraphs : [head, ...paragraphs]
    const full = all.join('\n\n')
    if (full.length <= NARRATION_MAX_CHARS) return { text: full, truncated: false }

    const first = head === '' ? 0 : 1
    const kept: string[] = []
    let length = 0
    for (const p of all) {
      const next = length + (kept.length > 0 ? 2 : 0) + p.length
      if (next > NARRATION_MAX_CHARS) break
      kept.push(p)
      length = next
    }
    if (kept.length <= first) {
      // Not one body paragraph fits whole: cut the first at a sentence in the room that is left.
      const prefix = kept.join('\n\n')
      const room = NARRATION_MAX_CHARS - (prefix === '' ? 0 : prefix.length + 2)
      // A title near the cap can leave no room at all: the title alone is the text then.
      const piece = room > 0 ? cutAt(all[kept.length], room) : ''
      if (piece !== '') kept.push(piece)
    }
    if (kept.length === 0) return null
    return { text: kept.join('\n\n'), truncated: true }
  } catch {
    return null
  }
}
