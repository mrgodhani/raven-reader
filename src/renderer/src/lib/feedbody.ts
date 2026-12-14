// Item bodies: whether a feed's body element holds HTML, text or inline markup, turned into one
// HTML string, with its relative addresses made absolute. Bodies stay untrusted: they are
// sanitised at render time (`renderArticleBody`), never here.

const hasScheme = (href: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(href)
const isWeb = (url: string): boolean => /^https?:\/\//i.test(url)

/** An address made absolute against `base`; left as written when there's nothing to resolve against. */
export function resolveUrl(href: string, base: string): string {
  if (!href || hasScheme(href)) return href
  try {
    return new URL(href, base).toString()
  } catch {
    return href
  }
}

/** The xml:base in force at an element: its own and its ancestors', outermost first. */
export function baseOf(el: Element, fallback: string): string {
  const chain: string[] = []
  for (let node: Element | null = el; node; node = node.parentElement) {
    const value = node.getAttribute('xml:base')
    if (value) chain.unshift(value)
  }
  return chain.reduce((base, value) => resolveUrl(value, base) || base, fallback)
}

/**
 * The address a body's relative addresses resolve against: an xml:base the feed declares at the
 * body or around it, else the item's own web address, else the feed's address.
 */
export function bodyBase(el: Element | undefined, itemUrl: string, feedUrl: string): string {
  for (let node: Element | null = el ?? null; node; node = node.parentElement) {
    if (node.getAttribute('xml:base')) return baseOf(node, feedUrl)
  }
  return isWeb(itemUrl) ? itemUrl : feedUrl
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/**
 * Plain text as HTML, escaped: a run of blank lines starts a paragraph, a single newline is a line
 * break. The newlines stay after the markup, so the text read back from it keeps its spaces.
 */
export function textToHtml(s: string): string {
  return s
    .split(/\n\s*\n/)
    .map((para) => para.trim())
    .filter(Boolean)
    .map((para) => `<p>${escapeHtml(para).replace(/\n/g, '<br>\n')}</p>`)
    .join('\n')
}

/** Tags common in feed bodies. A `<` before anything else (`3 < 5`, `<3`, `x <y`) is text. */
const HTML_TAG =
  /<\/?(?:a|abbr|article|aside|audio|b|big|blockquote|br|caption|center|cite|code|dd|del|details|dfn|div|dl|dt|em|embed|figcaption|figure|font|footer|h[1-6]|header|hr|i|iframe|img|ins|kbd|li|main|mark|nav|object|ol|p|picture|pre|q|s|script|section|small|source|span|strike|strong|style|sub|summary|sup|table|tbody|td|tfoot|th|thead|time|tr|tt|u|ul|video|wbr)(?=[\s/>]|$)|<!--/i

/** A character reference that survived XML decoding, so the feed escaped its text for HTML. */
const HTML_REFERENCE = /&(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);/i

/**
 * Whether a body that doesn't say what it is reads as HTML: it opens or closes a known tag, holds
 * a comment, or still has a character reference (`&eacute;`) after XML decoding. A tag the feed
 * escaped (`&lt;p&gt;`) has been decoded to `<p>` by now, so it counts as the tag it is.
 */
export function looksLikeHtml(s: string): boolean {
  return HTML_TAG.test(s) || HTML_REFERENCE.test(s)
}

/** Text that may be HTML: HTML stays as written, anything else is made HTML from text. */
const htmlOrText = (raw: string): string => (looksLikeHtml(raw) ? raw : textToHtml(raw))

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr'
])

const escapeText = (s: string): string =>
  s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)

/** One XML node as HTML: elements by their local name, with no namespace declarations. */
function nodeHtml(node: Node): string {
  if (node.nodeType === 3) return escapeText(node.nodeValue ?? '')
  // CDATA in a feed body holds HTML.
  if (node.nodeType === 4) return node.nodeValue ?? ''
  if (node.nodeType !== 1) return ''
  const el = node as Element
  const name = el.localName
  let attrs = ''
  for (const a of Array.from(el.attributes)) {
    if (a.name === 'xmlns' || a.prefix === 'xmlns') continue
    attrs += ` ${a.name}="${a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`
  }
  if (VOID.has(name.toLowerCase())) return `<${name}${attrs}>`
  return `<${name}${attrs}>${childrenHtml(el)}</${name}>`
}

const childrenHtml = (el: Element): string => Array.from(el.childNodes, nodeHtml).join('')

/** Markup inlined in an element (not escaped, not in CDATA) as an HTML string. */
const inlineHtml = (el: Element): string => childrenHtml(el).trim()

/** An RSS `description` or `content:encoded`: inline markup, HTML, or plain text. */
export function rssBody(el: Element | undefined): string {
  if (!el) return ''
  if (el.firstElementChild) return inlineHtml(el)
  const raw = el.textContent?.trim() ?? ''
  // Plain text with no line break or `<` reads the same as HTML, so it is kept as written.
  return /[\n<]/.test(raw) && !looksLikeHtml(raw) ? textToHtml(raw) : raw
}

/**
 * An Atom XHTML body. Its one wrapping `<div>` is not part of the content, and keeps today's
 * serialisation (with its `xmlns`); anything else, such as several top-level elements or text,
 * is read node by node.
 */
function xhtmlBody(el: Element): string {
  const div = el.firstElementChild
  const wrapped =
    div &&
    !div.nextElementSibling &&
    div.localName === 'div' &&
    Array.from(el.childNodes).every((n) => n === div || n.nodeType !== 3 || !n.nodeValue?.trim())
  if (!wrapped) return inlineHtml(el)
  return div.prefix ? inlineHtml(div) : div.innerHTML
}

const XML_TYPE = /^(?:xhtml|[^\s/]+\/(?:[^\s]+\+)?xml)$/

/**
 * An Atom (1.0 or 0.3) content or summary. `html` in any case, and no type with escaped HTML in
 * it, are HTML; `text` and other `text/*` types are text; XHTML and XML types (and 0.3's
 * `mode="xml"`) are inline markup; base64 (0.3's `mode="base64"`) and other types, such as an
 * image, are ignored.
 */
export function atomBody(el: Element | undefined): string {
  if (!el) return ''
  const type = (el.getAttribute('type') ?? '').split(';')[0].trim().toLowerCase()
  const mode = (el.getAttribute('mode') ?? '').trim().toLowerCase()
  if (mode === 'base64') return ''
  const raw = el.textContent?.trim() ?? ''
  if (XML_TYPE.test(type)) return mode === 'escaped' ? raw : xhtmlBody(el)
  if (type === 'html' || type === 'text/html' || (!type && mode === 'escaped')) {
    return el.firstElementChild ? inlineHtml(el) : raw
  }
  if (!type) return el.firstElementChild ? inlineHtml(el) : raw && htmlOrText(raw)
  if (type === 'text' || type.startsWith('text/')) return textToHtml(raw)
  return ''
}

/** An `itunes:summary` or `itunes:subtitle`: text in the spec, often HTML in practice. */
export function looseBody(el: Element | undefined): string {
  if (!el) return ''
  if (el.firstElementChild) return inlineHtml(el)
  const raw = el.textContent?.trim() ?? ''
  return raw && htmlOrText(raw)
}

/** A `media:description`: text unless its `type` says HTML. */
export function mediaDescriptionBody(el: Element | undefined): string {
  if (!el) return ''
  const raw = el.textContent?.trim() ?? ''
  return el.getAttribute('type')?.trim().toLowerCase() === 'html' ? raw : textToHtml(raw)
}

/**
 * An address in a body made absolute, when that gives a web address. A fragment (`#fn1`), an
 * address with a scheme (`javascript:`, `data:`, `mailto:`) and one that can't be resolved are
 * left exactly as found: the sanitiser decides about those later.
 */
function absoluteUrl(value: string, base: string): string {
  const href = value.trim()
  if (!href || href.startsWith('#') || hasScheme(href)) return value
  const resolved = resolveUrl(href, base)
  return isWeb(resolved) ? resolved : value
}

const SRCSET_ENTRY = /^(\S+)(\s+.*)?$/

function absoluteSrcset(srcset: string, base: string): string {
  return srcset
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const m = SRCSET_ENTRY.exec(entry)
      return m ? absoluteUrl(m[1], base) + (m[2] ?? '') : entry
    })
    .join(', ')
}

/**
 * A cheap test for an address attribute whose value has no scheme and isn't a fragment, or any
 * `srcset`. It may match text that only looks like one (the parse then changes nothing), but never
 * misses a real one, so a body without a relative address is never parsed.
 */
const MAYBE_RELATIVE =
  /[\s"'/](?:src|href|poster)\s*=\s*["']?\s*(?![a-z][a-z0-9+.-]*:|[#"'>])|[\s"'/]srcset\s*=/i

const URL_ATTRS = ['href', 'src', 'poster'] as const

/**
 * The body with its relative link, image and media addresses (`href`, `src`, `poster`, `srcset`)
 * made absolute against `base`, an http(s) address. Parsed once, inertly, and only when the body
 * may hold a relative address; otherwise, or when nothing changes, it is returned as written.
 */
export function absoluteBody(html: string, base: string): string {
  if (!html || !isWeb(base) || !MAYBE_RELATIVE.test(html)) return html
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  let changed = false
  for (const el of doc.body.querySelectorAll('[href], [src], [poster], [srcset]')) {
    for (const name of URL_ATTRS) {
      const value = el.getAttribute(name)
      if (value === null) continue
      const resolved = absoluteUrl(value, base)
      if (resolved !== value) {
        el.setAttribute(name, resolved)
        changed = true
      }
    }
    const srcset = el.getAttribute('srcset')
    if (srcset !== null) {
      const resolved = absoluteSrcset(srcset, base)
      if (resolved !== srcset) {
        el.setAttribute('srcset', resolved)
        changed = true
      }
    }
  }
  return changed ? doc.body.innerHTML : html
}
