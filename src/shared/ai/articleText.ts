/**
 * Plain text from stored article HTML, for a language model and for the offer rule.
 *
 * A hand-written, single forward scan over the string: it builds no DOM, loads and runs nothing,
 * and its output is only ever sent to a provider or measured, never shown. It is shared by the
 * main process (which has no DOMParser) and the renderer, so both agree on an article's length.
 */

/** A summary needs at least this many characters of plain text (about 170 words). */
export const MIN_SUMMARY_TEXT = 1_000

/** Pending separators, strongest last: a space, a line break, a blank line. */
const SPACE = 1
const LINE = 2
const PARA = 3

/** Elements whose content is raw text: dropped up to their closing tag, with no markup read. */
const DROP_RAW = new Set(['script', 'style', 'noscript', 'iframe', 'noembed', 'noframes', 'xmp'])
/** Elements whose content is markup: dropped up to the matching closing tag, counting nesting. */
const DROP_NESTED = new Set(['template', 'svg', 'object'])

const BLOCKS = new Map<string, number>()
for (const tag of [
  'address',
  'article',
  'aside',
  'blockquote',
  'center',
  'details',
  'dialog',
  'dir',
  'div',
  'dl',
  'fieldset',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'main',
  'menu',
  'nav',
  'ol',
  'p',
  'section',
  'table',
  'ul'
]) {
  BLOCKS.set(tag, PARA)
}
for (const tag of [
  'caption',
  'dd',
  'dt',
  'figcaption',
  'legend',
  'li',
  'option',
  'summary',
  'tbody',
  'tfoot',
  'thead',
  'tr'
]) {
  BLOCKS.set(tag, LINE)
}
BLOCKS.set('td', SPACE)
BLOCKS.set('th', SPACE)

/** Latin-1 names, U+00A0 to U+00FF in order. */
const LATIN1 =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr ' +
  'deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml ' +
  'Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times ' +
  'Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring ' +
  'aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ' +
  'ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'

const NAMED = new Map<string, string>()
LATIN1.split(' ').forEach((name, index) => NAMED.set(name, String.fromCharCode(0xa0 + index)))
for (const [name, char] of Object.entries({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  AMP: '&',
  LT: '<',
  GT: '>',
  QUOT: '"',
  nbsp: ' ',
  shy: '',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  zwnj: '‌',
  zwj: '‍',
  lrm: '‎',
  rlm: '‏',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  lsaquo: '‹',
  rsaquo: '›',
  dagger: '†',
  Dagger: '‡',
  bull: '•',
  hellip: '…',
  permil: '‰',
  prime: '′',
  Prime: '″',
  euro: '€',
  trade: '™',
  larr: '←',
  uarr: '↑',
  rarr: '→',
  darr: '↓',
  harr: '↔',
  minus: '−',
  le: '≤',
  ge: '≥',
  ne: '≠',
  asymp: '≈',
  infin: '∞',
  OElig: 'Œ',
  oelig: 'œ',
  Scaron: 'Š',
  scaron: 'š',
  Yuml: 'Ÿ',
  fnof: 'ƒ',
  circ: 'ˆ',
  tilde: '˜'
})) {
  NAMED.set(name, char)
}

/** What browsers read for the references 0x80 to 0x9F (Windows-1252). */
const WINDOWS_1252: Record<number, number> = {
  0x80: 0x20ac,
  0x82: 0x201a,
  0x83: 0x0192,
  0x84: 0x201e,
  0x85: 0x2026,
  0x86: 0x2020,
  0x87: 0x2021,
  0x88: 0x02c6,
  0x89: 0x2030,
  0x8a: 0x0160,
  0x8b: 0x2039,
  0x8c: 0x0152,
  0x8e: 0x017d,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0x98: 0x02dc,
  0x99: 0x2122,
  0x9a: 0x0161,
  0x9b: 0x203a,
  0x9c: 0x0153,
  0x9e: 0x017e,
  0x9f: 0x0178
}

const MAX_NAME = 32

/** HTML whitespace, inside tags. */
function isTagSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13 || c === 12
}

/** Whitespace that collapses in text: HTML whitespace and the no-break space. */
function isTextSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 0xa0
}

function isAlpha(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122)
}

function isAlnum(c: number): boolean {
  return isAlpha(c) || (c >= 48 && c <= 57)
}

function hexValue(c: number): number {
  if (c >= 48 && c <= 57) return c - 48
  const lower = c | 32
  if (lower >= 97 && lower <= 102) return lower - 87
  return -1
}

/** Whether `s` holds the lower-case ASCII letters `name` at `at`, in any case. */
function matchesName(s: string, at: number, name: string): boolean {
  if (at + name.length > s.length) return false
  for (let k = 0; k < name.length; k++) {
    if ((s.charCodeAt(at + k) | 32) !== name.charCodeAt(k)) return false
  }
  return true
}

function codePointText(value: number): string {
  if (value === 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return '�'
  return String.fromCodePoint(WINDOWS_1252[value] ?? value)
}

/** The reference starting at `t[amp]` (an `&`), or null when there is none to decode. */
function referenceAt(t: string, amp: number): { text: string; end: number } | null {
  const n = t.length
  let k = amp + 1
  if (t.charCodeAt(k) === 35 /* # */) {
    k++
    const hex = (t.charCodeAt(k) | 32) === 120 /* x */
    if (hex) k++
    const first = k
    let value = 0
    for (; k < n; k++) {
      const digit = hex ? hexValue(t.charCodeAt(k)) : t.charCodeAt(k) - 48
      if (digit < 0 || digit > (hex ? 15 : 9)) break
      // Clamp instead of overflowing: anything past the last code point is invalid anyway.
      value = Math.min(value * (hex ? 16 : 10) + digit, 0x110000)
    }
    if (k === first) return null
    if (t.charCodeAt(k) === 59 /* ; */) k++
    return { text: codePointText(value), end: k }
  }
  if (!isAlpha(t.charCodeAt(k))) return null
  const start = k
  while (k < n && k - start <= MAX_NAME && isAlnum(t.charCodeAt(k))) k++
  if (t.charCodeAt(k) !== 59) return null
  const text = NAMED.get(t.slice(start, k))
  return text === undefined ? null : { text, end: k + 1 }
}

/** Decodes character references in text. Runs only on text, after tags have been read. */
function decodeEntities(t: string): string {
  let amp = t.indexOf('&')
  if (amp < 0) return t
  let out = ''
  let from = 0
  while (amp >= 0) {
    const ref = referenceAt(t, amp)
    if (ref === null) {
      out += t.slice(from, amp + 1)
      from = amp + 1
    } else {
      out += t.slice(from, amp) + ref.text
      from = ref.end
    }
    amp = t.indexOf('&', from)
  }
  return out + t.slice(from)
}

/**
 * The index of the `>` that ends a tag whose attributes start at `from`, or -1 when the input
 * ends first. A quoted attribute value may hold `>`.
 */
function tagEnd(s: string, from: number): number {
  const n = s.length
  let previous = 0
  for (let k = from; k < n; k++) {
    const c = s.charCodeAt(k)
    if (c === 62 /* > */) return k
    if ((c === 34 || c === 39) && previous === 61 /* = */) {
      const close = s.indexOf(c === 34 ? '"' : "'", k + 1)
      if (close < 0) return -1
      k = close
      previous = c
      continue
    }
    if (!isTagSpace(c)) previous = c
  }
  return -1
}

/** Where the content of a raw-text element `name` starting at `from` ends, past its closing tag. */
function skipRaw(s: string, name: string, from: number): number {
  const n = s.length
  let k = from
  for (;;) {
    const open = s.indexOf('</', k)
    if (open < 0) return n
    const after = open + 2 + name.length
    if (matchesName(s, open + 2, name)) {
      if (after >= n) return n
      const c = s.charCodeAt(after)
      if (isTagSpace(c) || c === 47 /* / */ || c === 62 /* > */) {
        const gt = s.indexOf('>', after)
        return gt < 0 ? n : gt + 1
      }
    }
    k = open + 2
  }
}

/** Drops blank lines past the first, trailing spaces on every line, and space at either end. */
function tidyLines(text: string): string {
  const kept: string[] = []
  let blank = false
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    if (line === '') {
      if (!blank && kept.length > 0) kept.push('')
      blank = true
    } else {
      kept.push(line)
      blank = false
    }
  }
  return kept.join('\n').trim()
}

/** Pure and total: no DOM, never throws, never yields markup. Main and renderer both use it. */
export function articleText(html: string): string {
  if (typeof html !== 'string' || html === '') return ''
  const s = html
  const n = s.length
  const out: string[] = []
  let written = false
  let pending = 0
  let preDepth = 0
  let dropName: string | null = null
  let dropDepth = 0

  const flush = (): void => {
    if (pending !== 0 && written)
      out.push(pending === SPACE ? ' ' : pending === LINE ? '\n' : '\n\n')
    pending = 0
  }
  const separate = (level: number): void => {
    if (level > pending) pending = level
  }

  const emit = (raw: string, decode: boolean): void => {
    if (dropName !== null || raw === '') return
    const t = decode ? decodeEntities(raw) : raw
    if (preDepth > 0) {
      if (t === '') return
      flush()
      out.push(t.indexOf('\r') < 0 ? t : t.replace(/\r\n?/g, '\n'))
      written = true
      return
    }
    const len = t.length
    let k = 0
    while (k < len) {
      let wordStart = k
      while (wordStart < len && isTextSpace(t.charCodeAt(wordStart))) wordStart++
      if (wordStart > k) separate(SPACE)
      if (wordStart >= len) break
      let wordEnd = wordStart + 1
      while (wordEnd < len && !isTextSpace(t.charCodeAt(wordEnd))) wordEnd++
      flush()
      out.push(t.slice(wordStart, wordEnd))
      written = true
      k = wordEnd
    }
  }

  /** Reads the markup at `s[lt]` (a `<`) and returns where to carry on. */
  const markup = (lt: number): number => {
    const next = s.charCodeAt(lt + 1)
    if (next === 33 /* ! */) {
      if (s.startsWith('--', lt + 2)) {
        const start = lt + 4
        if (s.charCodeAt(start) === 62) return start + 1 // <!-->
        if (s.startsWith('->', start)) return start + 2 // <!--->
        const end = s.indexOf('-->', start)
        return end < 0 ? n : end + 3
      }
      if (s.startsWith('[CDATA[', lt + 2)) {
        const start = lt + 9
        const end = s.indexOf(']]>', start)
        emit(s.slice(start, end < 0 ? n : end), false)
        return end < 0 ? n : end + 3
      }
      const gt = s.indexOf('>', lt + 2)
      return gt < 0 ? n : gt + 1
    }
    if (next === 63 /* ? */) {
      const gt = s.indexOf('>', lt + 2)
      return gt < 0 ? n : gt + 1
    }
    const closing = next === 47 /* / */
    const nameStart = closing ? lt + 2 : lt + 1
    if (!isAlpha(s.charCodeAt(nameStart))) {
      emit('<', false)
      return lt + 1
    }
    let nameEnd = nameStart + 1
    while (nameEnd < n) {
      const c = s.charCodeAt(nameEnd)
      if (isTagSpace(c) || c === 47 || c === 62) break
      nameEnd++
    }
    const gt = tagEnd(s, nameEnd)
    if (gt < 0) return n
    const name = s.slice(nameStart, nameEnd).toLowerCase()
    const selfClosing = gt > nameEnd && s.charCodeAt(gt - 1) === 47
    const after = gt + 1

    if (!closing && DROP_RAW.has(name)) return skipRaw(s, name, after)
    if (dropName !== null) {
      if (name === dropName) {
        if (closing) {
          if (--dropDepth === 0) dropName = null
        } else if (!selfClosing) {
          dropDepth++
        }
      }
      return after
    }
    if (!closing && DROP_NESTED.has(name)) {
      if (!selfClosing) {
        dropName = name
        dropDepth = 1
      }
      return after
    }
    if (name === 'br') {
      // Two line breaks in a row are how many feeds mark a paragraph.
      pending = pending >= LINE ? PARA : LINE
      return after
    }
    if (name === 'pre') {
      separate(PARA)
      if (closing) preDepth = Math.max(0, preDepth - 1)
      else if (!selfClosing) preDepth++
      return after
    }
    const level = BLOCKS.get(name)
    if (level !== undefined) separate(level)
    return after
  }

  let i = 0
  while (i < n) {
    const lt = s.indexOf('<', i)
    const textEnd = lt < 0 ? n : lt
    if (textEnd > i) emit(s.slice(i, textEnd), true)
    if (lt < 0) break
    i = markup(lt)
  }
  return tidyLines(out.join(''))
}

/**
 * Whether to offer Summarise for an article, given the HTML on screen: `'ready'` with enough
 * plain text, `'needs-full'` when the full article must be fetched first, `null` not at all.
 */
export function summaryOffer(
  article: { media?: unknown },
  shownHtml: string,
  canFetchFull: boolean
): 'ready' | 'needs-full' | null {
  if (article.media) return null
  if (articleText(shownHtml).length >= MIN_SUMMARY_TEXT) return 'ready'
  return canFetchFull ? 'needs-full' : null
}
