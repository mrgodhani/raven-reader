// Reads one line of model text into plain and **bold** parts.
// The model's output is untrusted: every character is literal text except a **bold** pair. It never
// produces markup, never interprets a link, tag or entity, and no input makes it throw. The scan
// is a single forward pass (no backtracking regex), so a huge line stays fast.

export interface InlinePart {
  text: string
  bold?: true
}

/** Splits `line` into plain and bold parts. A `**` with no partner, or around blank text, stays. */
export function inlineParts(line: string): InlinePart[] {
  const s = line
  const parts: InlinePart[] = []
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

/** The parts as text, with no bold markers. */
export function inlinePlainText(parts: InlinePart[]): string {
  return parts.map((part) => part.text).join('')
}
