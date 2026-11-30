import DOMPurify from 'dompurify'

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

function afterAttributes(node: Element): void {
  markDirection(node)
  guardLanguageHint(node)
}

// Feed HTML is untrusted input from the open web. Everything rendered with v-html passes here first.
export function sanitizeArticleHtml(html: string): string {
  DOMPurify.addHook('afterSanitizeAttributes', afterAttributes)
  try {
    return DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      // The URL pattern below is tested against every attribute DOMPurify doesn't know to be
      // URL-free, which would strip `dir="rtl"` and `lang="ar"` as "not a URL". A direction or
      // language the feed itself set is content, so these two are marked safe to keep.
      ADD_URI_SAFE_ATTR: ['dir', 'lang'],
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
      ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#|\/|\.\/|data:image\/)/i
    })
  } finally {
    DOMPurify.removeHook('afterSanitizeAttributes')
  }
}
