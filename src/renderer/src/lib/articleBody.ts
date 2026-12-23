// The reading pane's body pipeline: read language and table hints, sanitise, decorate code blocks and
// tables, then (optionally) bionic reading. The order matters: hints live on markup the sanitiser would drop,
// decoration needs sanitised input, and bionic must not touch Raven's own code blocks.

import { toBionicHtml } from './bionic'
import { readCodeHints } from './codeHints'
import { absoluteBody } from './feedbody'
import { decorateCodeBlocks } from './highlight'
import { sanitizeArticleHtml } from './sanitize'
import { decorateTables, readTableHints } from './tables'

export interface ArticleBodyOptions {
  bionic: boolean
  labels: { copy: string }
  /** The article's web address; relative and protocol-relative addresses in the body resolve against it. */
  base?: string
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

/**
 * Article HTML ready for `v-html`: addresses → hints → sanitise → decorate → bionic.
 */
export function renderArticleBody(html: string, options: ArticleBodyOptions): string {
  if (!html) return ''
  // Sync providers send bodies as written, so their relative addresses are resolved here; the
  // sanitiser then refuses any `//host` that is left (no base, or a base that isn't a web address).
  const resolved = options.base ? absoluteBody(html, options.base) : html
  const decorated = decorateTables(
    decorateCodeBlocks(sanitizeArticleHtml(withHints(resolved)), { copy: options.labels.copy })
  )
  return options.bionic ? bionicAroundCode(decorated) : decorated
}
