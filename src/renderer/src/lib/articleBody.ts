// What the reading pane shows of an article's text: the body, and whether its cover goes above it.
// The order matters: late pictures get their address before addresses are resolved, hints live on
// markup the sanitiser would drop, decoration needs sanitised input, and bionic must not touch
// Raven's own code blocks. The cover is judged last, against what will really be on screen.

import { toBionicHtml } from './bionic'
import { readCodeHints } from './codeHints'
import { absoluteBody } from './feedbody'
import { decorateCodeBlocks } from './highlight'
import { loadLazyPictures, loadsPicture } from './leadImage'
import { sanitizeArticleHtml } from './sanitize'
import { decorateTables, readTableHints } from './tables'

export interface DisplayOptions {
  bionic: boolean
  labels: { copy: string }
  /** The article's web address; relative and protocol-relative addresses in the body resolve against it. */
  base?: string
  /** The article's cover picture, if it has one. */
  cover?: string
}

export interface DisplayedArticle {
  /** The body, ready for `v-html`. */
  html: string
  /** The cover to show above the body; undefined when there is none or the body shows it. */
  cover: string | undefined
}

const PLACEHOLDER = 'data-raven-code'

function withHints(html: string): string {
  if (!/<(?:pre|table)[\s>/]/i.test(html)) return html
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  readCodeHints(doc.body)
  readTableHints(doc.body)
  return doc.body.innerHTML
}

/** Bionic reading over everything except code blocks, which come back byte for byte. */
function bionicAroundCode(html: string): string {
  if (!html.includes('code-block')) return toBionicHtml(html)
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  const blocks = Array.from(doc.body.querySelectorAll('.code-block'))
  blocks.forEach((block, i) => {
    const marker = doc.createElement('div')
    marker.setAttribute(PLACEHOLDER, String(i))
    block.replaceWith(marker)
  })
  const out = new DOMParser().parseFromString(
    `<body>${toBionicHtml(doc.body.innerHTML)}</body>`,
    'text/html'
  )
  for (const marker of Array.from(out.body.querySelectorAll(`[${PLACEHOLDER}]`))) {
    const block = blocks[Number(marker.getAttribute(PLACEHOLDER))]
    marker.replaceWith(out.importNode(block, true))
  }
  return out.body.innerHTML
}

// Late pictures → addresses → hints → sanitise → decorate.
function safeBody(html: string, { base, labels }: DisplayOptions): string {
  const loaded = loadLazyPictures(html, base)
  // Sync providers send bodies as written, so their relative addresses are resolved here; the
  // sanitiser then refuses any `//host` that is left (no base, or a base that isn't a web address).
  const resolved = base ? absoluteBody(loaded, base) : loaded
  return decorateTables(
    decorateCodeBlocks(sanitizeArticleHtml(withHints(resolved)), { copy: labels.copy })
  )
}

// Feeds often take the cover from the article's own first picture; it is shown once, not twice.
function showsCover(body: string, cover: string, base: string | undefined): boolean {
  if (!/<img[\s/>]/i.test(body)) return false
  const doc = new DOMParser().parseFromString(`<body>${body}</body>`, 'text/html')
  return loadsPicture(doc.body, cover, base)
}

/** An article's text as the reading pane shows it, from its HTML as the publisher wrote it. */
export function displayArticle(html: string, options: DisplayOptions): DisplayedArticle {
  const { base, bionic } = options
  const cover = options.cover || undefined
  if (!html) return { html: '', cover }
  const body = safeBody(html, options)
  return {
    html: bionic ? bionicAroundCode(body) : body,
    cover: cover && !showsCover(body, cover, base) ? cover : undefined
  }
}
