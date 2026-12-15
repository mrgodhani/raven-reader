// Turns feed XML into a Document, repairing what it can (SPEC-discovery-coverage R1, R2, R7).
// parseXml tries layers in order and stops at the first that parses; each layer is a pure
// string function, so it can be tested without a DOM parser's quirks.

/** Namespaces of the prefixes the parser reads. */
export const NS: Record<string, string> = {
  content: 'http://purl.org/rss/1.0/modules/content/',
  dc: 'http://purl.org/dc/elements/1.1/',
  media: 'http://search.yahoo.com/mrss/',
  itunes: 'http://www.itunes.com/dtds/podcast-1.0.dtd',
  yt: 'http://www.youtube.com/xml/schemas/2015'
}

/** Standard namespaces of prefixes the parser doesn't read, for declaring one a feed forgot. */
const OTHER_NS: Record<string, string> = {
  atom: 'http://www.w3.org/2005/Atom',
  georss: 'http://www.georss.org/georss',
  slash: 'http://purl.org/rss/1.0/modules/slash/',
  wfw: 'http://wellformedweb.org/CommentAPI/',
  sy: 'http://purl.org/rss/1.0/modules/syndication/',
  dcterms: 'http://purl.org/dc/terms/',
  googleplay: 'http://www.google.com/schemas/play-podcasts/1.0',
  podcast: 'https://podcastindex.org/namespace/1.0',
  feedburner: 'http://rssnamespace.org/feedburner/ext/1.0'
}

const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos'])

/**
 * Makes sloppy feed XML parseable: drops control characters, escapes bare ampersands and
 * turns HTML entities XML doesn't define (&nbsp; &copy; ...) into numeric references.
 * CDATA sections are left alone.
 */
export function repairXml(input: string): string {
  const decoder = document.createElement('textarea')
  const fix = (part: string): string =>
    part.replace(/&(#?[a-zA-Z0-9]+);|&/g, (match: string, name?: string) => {
      if (!name) return '&amp;'
      if (name.startsWith('#')) {
        return /^#(\d+|x[0-9a-f]+)$/i.test(name) ? match : `&amp;${match.slice(1)}`
      }
      if (XML_ENTITIES.has(name)) return match
      decoder.innerHTML = match
      const text = decoder.value
      return text === match
        ? `&amp;${match.slice(1)}`
        : Array.from(text, (c) => `&#${c.codePointAt(0)};`).join('')
    })
  return (
    input
      // eslint-disable-next-line no-control-regex -- stripping them is the point
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
      .map((part) => (part.startsWith('<![CDATA[') ? part : fix(part)))
      .join('')
  )
}

const PREFIX = /^[\p{L}_][\p{L}\p{N}_.-]*$/u
const START_TAG = /<([\p{L}_][^\s/>]*)((?:[^>"'<]|"[^"<]*"|'[^'<]*')*)>/gu
const ATTRIBUTE = /([^\s=/>"']+)\s*=\s*(?:"[^"]*"|'[^']*')/g

/** The namespace an undeclared prefix is bound to: its standard one if known, else a placeholder. */
function namespaceFor(prefix: string): string {
  if (Object.hasOwn(NS, prefix)) return NS[prefix]
  if (Object.hasOwn(OTHER_NS, prefix)) return OTHER_NS[prefix]
  return `urn:raven:undeclared:${prefix}`
}

/**
 * Declares, on the root element, every prefix the document uses on an element or attribute name
 * but never declares anywhere (`media:content` with no `xmlns:media`), or returns null when there
 * is none. A prefix the document declares anywhere is left alone, whatever it's bound to, and
 * `xml` and `xmlns` are never declared. CDATA, comments and processing instructions are skipped.
 */
export function declarePrefixes(input: string): string | null {
  const blank = (match: string): string => ' '.repeat(match.length)
  const markup = input.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, blank)
  const declared = new Set<string>()
  const used = new Set<string>()
  let rootEnd = -1
  for (const tag of markup.matchAll(START_TAG)) {
    if (rootEnd < 0) rootEnd = tag.index + 1 + tag[1].length
    const names = [tag[1], ...Array.from(tag[2].matchAll(ATTRIBUTE), (a) => a[1])]
    for (const name of names) {
      const colon = name.indexOf(':')
      if (colon < 0) continue
      const prefix = name.slice(0, colon)
      if (prefix === 'xmlns') declared.add(name.slice(colon + 1))
      else used.add(prefix)
    }
  }
  const missing = [...used].filter(
    (p) => p !== 'xml' && p !== 'xmlns' && !declared.has(p) && PREFIX.test(p)
  )
  if (rootEnd < 0 || !missing.length) return null
  const declarations = missing.map((p) => ` xmlns:${p}="${namespaceFor(p)}"`).join('')
  return input.slice(0, rootEnd) + declarations + input.slice(rootEnd)
}

/** CDATA, comments and processing instructions, including one a cut-off document leaves open. */
const OPAQUE = /<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?(?:\?>|$)/g
const CDATA = /(<!\[CDATA\[[\s\S]*?(?:\]\]>|$))/
const CDATA_OR_COMMENT = /(<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<!--[\s\S]*?(?:-->|$))/

/** The input with CDATA, comments and processing instructions blanked out, same length. */
const mask = (input: string): string => input.replace(OPAQUE, (m) => ' '.repeat(m.length))

/** Applies `fix` to every part of the input that isn't in `opaque` (a capturing pattern). */
const outside = (input: string, opaque: RegExp, fix: (part: string) => string): string =>
  input
    .split(opaque)
    .map((part, i) => (i % 2 ? part : fix(part)))
    .join('')

/** The start of a feed root element: rss, feed or rdf:RDF, any prefix, any case. */
const ROOT = /<((?:[\w.-]+:)?(?:rss|feed|rdf))(?=[\s/>])/i
/** A whole start tag, from its `<` (sticky: set lastIndex first). */
const TAG_AT = /<[^\s/>]+(?:[^>"'<]|"[^"<]*"|'[^'<]*')*>/y
const INTERNAL_DOCTYPE = /<!DOCTYPE[^[>]*\[[\s\S]*?\]\s*>/i

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The start tag at `index` of the masked text, or null when it's cut off or malformed. */
function tagAt(masked: string, index: number): string | null {
  TAG_AT.lastIndex = index
  return TAG_AT.exec(masked)?.[0] ?? null
}

/** Where the element named `name`, whose start tag ends at `from`, closes; -1 if it doesn't. */
function closeOf(masked: string, name: string, from: number): number {
  const close = new RegExp(`</${escapeRegExp(name)}\\s*>`, 'g')
  close.lastIndex = from
  const found = close.exec(masked)
  return found ? found.index + found[0].length : -1
}

/** The document from its feed root to the root's end, and whether that end was found. */
function rootSpan(input: string): { text: string; closed: boolean } | null {
  const masked = mask(input)
  const root = ROOT.exec(masked)
  if (!root) return null
  const doctype = INTERNAL_DOCTYPE.exec(masked.slice(0, root.index))
  const kept = doctype ? input.slice(doctype.index, doctype.index + doctype[0].length) : ''
  const tag = tagAt(masked, root.index)
  if (!tag) return { text: kept + input.slice(root.index), closed: false }
  const tagEnd = root.index + tag.length
  const end = tag.endsWith('/>') ? tagEnd : closeOf(masked, root[1], tagEnd)
  return { text: kept + input.slice(root.index, end < 0 ? undefined : end), closed: end >= 0 }
}

/**
 * Cuts the document down to its feed root: drops whatever comes before it (a PHP warning, HTML, a
 * second XML declaration, a UTF-8 byte-order mark read as `ï»¿`) and whatever follows its closing
 * tag (text, an injected script). A DOCTYPE with an internal subset is kept, since its entities
 * may be used. A cut-off document keeps everything after the root's start. Null when there's no
 * rss, feed or RDF root outside CDATA and comments.
 */
export function trimToRoot(input: string): string | null {
  return rootSpan(input)?.text ?? null
}

/** A processing instruction, a comment or white space, any number, before the DOCTYPE. */
const PROLOG_DOCTYPE =
  /^((?:\s|<\?(?:[^?]|\?(?!>))*\?>|<!--(?:[^-]|-(?!->))*-->)*)<!DOCTYPE\b(?:[^>[\]"']|"[^"]*"|'[^']*')*>/i

/**
 * Drops a DOCTYPE without an internal subset from the prolog. Chromium reads the external DTD's
 * absence as permission to drop every HTML entity (`&eacute;`) without a parse error, so the
 * entity repair would never run. One with an internal subset (`[...]`) is left alone.
 */
export function dropDoctype(input: string): string {
  return input.replace(PROLOG_DOCTYPE, '$1')
}

const CHAR_REF = /&#(?:x([0-9a-f]+)|(\d+));/gi

/** Whether XML 1.0 allows the character (its `Char` production). */
const xmlChar = (cp: number): boolean =>
  cp === 0x9 ||
  cp === 0xa ||
  cp === 0xd ||
  (cp >= 0x20 && cp <= 0xd7ff) ||
  (cp >= 0xe000 && cp <= 0xfffd) ||
  (cp >= 0x10000 && cp <= 0x10ffff)

const codePoint = (hex: string | undefined, dec: string | undefined): number =>
  hex !== undefined ? parseInt(hex, 16) : Number(dec)

/**
 * Drops character references XML forbids (`&#0;`, a surrogate, past U+10FFFF, a C0 control but
 * tab and line ends) and the raw non-characters U+FFFE and U+FFFF, which no part may hold, CDATA
 * included. A reference inside CDATA is only text, so it stays.
 */
export function dropForbiddenChars(input: string): string {
  return outside(input.replace(/[￾￿]/g, ''), CDATA, (part) =>
    part.replace(CHAR_REF, (ref, hex?: string, dec?: string) =>
      xmlChar(codePoint(hex, dec)) ? ref : ''
    )
  )
}

/** Windows-1252's characters for 0x80–0x9F; 0 where it defines none. */
const WINDOWS_1252 = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0, 0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161,
  0x203a, 0x0153, 0, 0x017e, 0x0178
]
const C1_REF = /&#(?:x0*([89][0-9a-f])|0*(1[2-5]\d));/gi

/**
 * Reads `&#128;`–`&#159;` as the Windows-1252 characters a feed meant (`It&#146;s` is "It’s"),
 * not the C1 controls XML takes them for; the five codes Windows-1252 leaves undefined are
 * dropped. Runs before the first parse, because those references are well-formed. CDATA is
 * left alone.
 */
export function mapWindows1252(input: string): string {
  C1_REF.lastIndex = 0
  if (!C1_REF.test(input)) return input
  return outside(input, CDATA, (part) =>
    part.replace(C1_REF, (ref, hex?: string, dec?: string) => {
      const cp = codePoint(hex, dec)
      if (cp < 0x80 || cp > 0x9f) return ref
      const mapped = WINDOWS_1252[cp - 0x80]
      return mapped ? String.fromCodePoint(mapped) : ''
    })
  )
}

const ATTRIBUTE_WITH_SPACE = /(\s*)([^\s=/>"']+)\s*=\s*(?:"[^"]*"|'[^']*')/g

/** Keeps the first of an attribute repeated on one element, a repeated `xmlns:*` included. */
export function dedupeAttributes(input: string): string {
  return outside(input, CDATA_OR_COMMENT, (part) =>
    part.replace(START_TAG, (tag, name: string, attrs: string) => {
      const seen = new Set<string>()
      let repeated = false
      const kept = attrs.replace(ATTRIBUTE_WITH_SPACE, (a, _space, attribute: string) => {
        if (!seen.has(attribute)) {
          seen.add(attribute)
          return a
        }
        repeated = true
        return ''
      })
      return repeated ? `<${name}${kept}>` : tag
    })
  )
}

/** Fixes that are safe on any document, so they run before the first parse. */
const preParse = (input: string): string => mapWindows1252(dropDoctype(input))

/** The cleaning layer, or null when the document has no feed root to clean towards. */
function cleanXml(input: string): { text: string; closed: boolean } | null {
  const span = rootSpan(input)
  if (!span) return null
  return { ...span, text: dedupeAttributes(dropForbiddenChars(dropDoctype(span.text))) }
}

const startsOf = (masked: string, pattern: RegExp): number[] =>
  Array.from(masked.matchAll(pattern), (m) => m.index)

/**
 * The last layer, for a document that is still broken or was cut off by the size cap: keeps every
 * complete `<item>` (RSS, RDF) or `<entry>` (Atom) and rebuilds the document around them, with
 * the head before the first one (or, if that's broken, just the root and channel start tags) and
 * the closing tags it lost. An item broken inside is dropped. Null with no feed root or no
 * complete item.
 */
export function salvageXml(
  input: string,
  parse: (xml: string) => Document | null
): Document | null {
  const masked = mask(input)
  const root = ROOT.exec(masked)
  const rootTag = root && tagAt(masked, root.index)
  if (!root || !rootTag || rootTag.endsWith('/>')) return null
  const item = /feed$/i.test(root[1]) ? 'entry' : 'item'
  const starts = startsOf(masked, new RegExp(`<(?:[\\w.-]+:)?${item}(?=[\\s/>])`, 'gi'))
  const closes = Array.from(
    masked.matchAll(new RegExp(`</(?:[\\w.-]+:)?${item}\\s*>`, 'gi')),
    (m) => m.index + m[0].length
  )
  const blocks: string[] = []
  let c = 0
  for (let s = 0; s < starts.length; s++) {
    while (c < closes.length && closes[c] <= starts[s]) c++
    if (c >= closes.length) break
    // Another item starts before this one closes: this one never closed.
    if (s + 1 < starts.length && starts[s + 1] < closes[c]) continue
    blocks.push(input.slice(starts[s], closes[c]))
    c++
  }
  if (!blocks.length) return null

  const headEnd = starts[0]
  const head = masked.slice(0, headEnd)
  const channel = /<((?:[\w.-]+:)?channel)(?=[\s/>])/i.exec(head)
  const channelTag = channel && tagAt(masked, channel.index)
  const channelOpen =
    !!channel &&
    !!channelTag &&
    !channelTag.endsWith('/>') &&
    closeOf(head, channel[1], channel.index + channelTag.length) < 0
  const closers = `${channelOpen ? `</${channel![1]}>` : ''}</${root[1]}>`
  const bare =
    input.slice(0, root.index) +
    input.slice(root.index, root.index + rootTag.length) +
    (channelOpen ? input.slice(channel!.index, channel!.index + channelTag!.length) : '')
  const heads = [input.slice(0, headEnd), bare]

  const build = (h: string, items: string[]): Document | null =>
    parse(`${h}${items.join('\n')}${closers}`)
  const withHead = (items: string[]): Document | null => {
    for (const h of heads) {
      const doc = build(h, items)
      if (doc) return doc
    }
    return null
  }
  const whole = withHead(blocks)
  if (whole) return whole
  // Some item is broken inside: halve the list until each part parses or is one bad item.
  const good = (list: string[]): string[] => {
    if (!list.length || build(bare, list)) return list
    if (list.length === 1) return []
    const mid = list.length >> 1
    return [...good(list.slice(0, mid)), ...good(list.slice(mid))]
  }
  const kept = good(blocks)
  return kept.length ? withHead(kept) : null
}

/** The parsed document, or null when the text isn't well-formed XML (or there's no text). */
function parse(text: string | null): Document | null {
  if (text === null) return null
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  return doc.getElementsByTagName('parsererror').length ? null : doc
}

/**
 * Parses feed XML, trying each layer in turn and stopping at the first that parses: the document
 * as it is (after the fixes safe on any document), the entity repair, undeclared prefixes, the
 * cleaning, then salvaging the complete items. Null when no layer gives a document.
 */
export function parseXml(input: string): Document | null {
  const ready = preParse(input)
  const parsed = parse(ready)
  if (parsed) return parsed
  const repaired = repairXml(ready)
  const layered = (repaired === ready ? null : parse(repaired)) ?? parse(declarePrefixes(repaired))
  if (layered) return layered
  const cleaned = cleanXml(repaired)
  if (!cleaned) return null
  const declared = declarePrefixes(cleaned.text) ?? cleaned.text
  // A root that never closes can't parse: that document was cut off, so go straight to salvage.
  return (cleaned.closed ? parse(declared) : null) ?? salvageXml(declared, parse)
}
