/**
 * Which character encoding a fetched body is decoded with. Pure: no Electron, no I/O.
 *
 * The order is a BOM, then the response header, then the XML prolog's `encoding` (when the bytes
 * start like XML), then a `<meta charset>` or `http-equiv` label (except in a feed whose bytes are
 * XML), else UTF-8. Three guards keep a wrong label from garbling text:
 * - non-ASCII bytes that are valid UTF-8 are read as UTF-8 whatever a header, prolog or meta says,
 *   so a mislabelled UTF-8 feed stays correct;
 * - a UTF-16 (or UTF-32) label with no BOM is ignored;
 * - a label TextDecoder doesn't know, or can't use, falls through to the next source.
 */

export interface CharsetInput {
  bytes: Uint8Array
  /** The raw `Content-Type` header, or `''`. */
  contentType: string
  expect: 'feed' | 'page'
}

/** How far into the body the prolog and `<meta>` are looked for. */
const PROLOG_BYTES = 200
const META_BYTES = 2048

/** The `charset` parameter of a `Content-Type`, with or without quotes or spaces around `=`. */
export function charsetOf(contentType: string): string | null {
  return /(?:^|[;\s])charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(contentType)?.[1] ?? null
}

/** The first bytes, one character per byte, for looking at ASCII markup. */
const asciiHead = (bytes: Uint8Array, length: number): string =>
  new TextDecoder('latin1').decode(bytes.subarray(0, length))

function bomLabel(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8'
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  return null
}

/**
 * True when the bytes hold non-ASCII text that is valid UTF-8. An incomplete character at the very
 * end (the size cap can cut one) doesn't count against it, but nor does it count for it: a lone
 * legacy byte at the end looks like one, so at least one whole non-ASCII character is needed.
 */
function isNonAsciiUtf8(bytes: Uint8Array): boolean {
  if (!bytes.some((byte) => byte >= 0x80)) return false
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true })
    return /[\u0080-\uffff]/.test(text)
  } catch {
    return false
  }
}

/**
 * The canonical TextDecoder name for a label, or null when it can't be used without a BOM: an
 * unknown label, the `replacement` encoding, or UTF-16 (UTF-32 is unknown to TextDecoder).
 */
function usable(label: string | null): string | null {
  if (!label) return null
  let encoding: string
  try {
    encoding = new TextDecoder(label).encoding
  } catch {
    return null
  }
  if (encoding === 'replacement' || encoding.startsWith('utf-16')) return null
  return encoding
}

const startsLikeXml = (head: string): boolean => /^\s*<\?xml[\s?]/.test(head)

/** The root of an RSS, Atom or RDF feed, with or without a prolog before it. */
const startsLikeFeed = (head: string): boolean =>
  startsLikeXml(head) || /^\s*<(?:rss|feed|rdf:RDF)[\s>/]/i.test(head)

function prologLabel(bytes: Uint8Array): string | null {
  const head = asciiHead(bytes, PROLOG_BYTES)
  if (!startsLikeXml(head)) return null
  return /^\s*<\?xml[^>]*?\sencoding\s*=\s*["']\s*([\w.:-]+)/.exec(head)?.[1] ?? null
}

function metaLabel(bytes: Uint8Array): string | null {
  const head = asciiHead(bytes, META_BYTES)
  return /<meta\s[^>]*?charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head)?.[1] ?? null
}

/** The TextDecoder label to read a fetched body with. Always one TextDecoder accepts. */
export function chooseCharset({ bytes, contentType, expect }: CharsetInput): string {
  // A BOM is certain. The decoder drops it, so nothing is stripped here.
  const bom = bomLabel(bytes)
  if (bom) return bom
  // Valid UTF-8 beyond ASCII is almost never a legacy encoding read right; the label is wrong.
  if (isNonAsciiUtf8(bytes)) return 'utf-8'
  const header = usable(charsetOf(contentType))
  if (header) return header
  const prolog = usable(prologLabel(bytes))
  if (prolog) return prolog
  // A feed's XML has no `<meta>` of its own; one there is quoted content. An HTML homepage
  // fetched while looking for a feed does have one.
  const skipMeta = expect === 'feed' && startsLikeFeed(asciiHead(bytes, PROLOG_BYTES))
  const meta = skipMeta ? null : usable(metaLabel(bytes))
  if (meta) return meta
  return 'utf-8'
}
