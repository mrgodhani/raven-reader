import DOMPurify from 'dompurify'
import { parseSrcset } from './srcset'
import { isCellAlign } from './tables'

// Blocks of article text. Each one is marked `dir="auto"` so it takes the direction of its own
// first strong character: an Arabic paragraph between English ones, or the reverse, reads and
// aligns correctly whatever language the interface is in. Code blocks are left alone.
const TEXT_BLOCKS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'div',
  'figcaption',
  'dt',
  'dd',
  'th',
  'td'
])

function markDirection(node: Element): void {
  if (TEXT_BLOCKS.has(node.nodeName.toLowerCase()) && !node.hasAttribute('dir')) {
    node.setAttribute('dir', 'auto')
  }
}

// `data-lang` is Raven's own language hint, written by `readCodeHints` and read by the highlighter.
// Anything a feed supplies is kept only on a `pre` and only in the hint's shape.
const LANG_SHAPE = /^[a-z0-9+#._-]{1,32}$/

function guardLanguageHint(node: Element): void {
  if (!node.hasAttribute('data-lang')) return
  const ok =
    node.nodeName.toLowerCase() === 'pre' && LANG_SHAPE.test(node.getAttribute('data-lang') ?? '')
  if (!ok) node.removeAttribute('data-lang')
}

// A single leading `/` is a path on the page's own origin and is allowed. `//host` and `/\host` are
// not: the URL parser reads a backslash as a slash, so both name another host (an `app://host/…`
// request, or a `file://host/…` share on Windows). DOMPurify strips whitespace and control
// characters before it tests, so `/\t/host` is caught too.
const SAFE_URI = /^(?:https?:|mailto:|#|\/(?![/\\])|\.\/|data:image\/)/i
// eslint-disable-next-line no-control-regex
const URI_NOISE = /[\u0000-\u0020\u00A0\u1680\u180E\u2000-\u2029\u205F\u3000]/g

// DOMPurify tests a whole `srcset` value against the pattern, which only looks at its start, so a
// later candidate (`/ok.png 1x, //evil/x.png 2x`) would get through. Each address is checked here.
function guardSrcset(node: Element): void {
  const srcset = node.getAttribute('srcset')
  if (srcset === null) return
  const kept = parseSrcset(srcset).filter(({ url }) => SAFE_URI.test(url.replace(URI_NOISE, '')))
  if (kept.length === 0) node.removeAttribute('srcset')
  else node.setAttribute('srcset', kept.map((c) => `${c.url} ${c.descriptor}`.trim()).join(', '))
}

// A picture keeps the size it gives itself, in pixels, so a feed's 150px thumbnail isn't stretched
// across the column. A size on anything else is page layout, and would push tables off the column.
function guardSize(node: Element): void {
  for (const name of ['width', 'height']) {
    const value = node.getAttribute(name)
    if (value === null) continue
    if (node.nodeName.toLowerCase() !== 'img' || !/^\d{1,5}$/.test(value)) {
      node.removeAttribute(name)
    }
  }
}

// A table's own colours, borders and floats belong to the page it came from: a white cell would hold
// Raven's light text in the dark theme. Alignment comes back as `data-align` (`readTableHints`).
const TABLE_PARTS = new Set([
  'table',
  'caption',
  'colgroup',
  'col',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td'
])
const TABLE_LOOKS = [
  'align',
  'valign',
  'bgcolor',
  'background',
  'border',
  'bordercolor',
  'cellpadding',
  'cellspacing',
  'frame',
  'rules',
  'nowrap'
]

function guardTable(node: Element): void {
  const name = node.nodeName.toLowerCase()
  if (TABLE_PARTS.has(name)) for (const attr of TABLE_LOOKS) node.removeAttribute(attr)
  const align = node.getAttribute('data-align')
  if (align !== null && !((name === 'th' || name === 'td') && isCellAlign(align))) {
    node.removeAttribute('data-align')
  }
}

function afterAttributes(node: Element): void {
  guardSize(node)
  markDirection(node)
  guardSrcset(node)
  guardLanguageHint(node)
  guardTable(node)
}

// Feed HTML is untrusted input from the open web. Everything rendered with v-html passes here first.
export function sanitizeArticleHtml(html: string): string {
  DOMPurify.addHook('afterSanitizeAttributes', afterAttributes)
  try {
    return DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      // The URL pattern below is tested against every attribute DOMPurify doesn't know to be
      // URL-free, which would strip `dir="rtl"` and `lang="ar"` as "not a URL". A direction or
      // language the feed itself set is content, so these two are marked safe to keep. So are
      // sizes, which `guardSize` then checks, and a table's merged cells and header scopes, without
      // which its values land under the wrong column.
      ADD_URI_SAFE_ATTR: ['dir', 'lang', 'width', 'height', 'colspan', 'rowspan', 'scope'],
      FORBID_TAGS: [
        'style',
        'iframe',
        'form',
        'input',
        'button',
        'textarea',
        'select',
        'object',
        'embed'
      ],
      FORBID_ATTR: ['style', 'class', 'id'],
      ALLOWED_URI_REGEXP: SAFE_URI
    })
  } finally {
    DOMPurify.removeHook('afterSanitizeAttributes')
  }
}
