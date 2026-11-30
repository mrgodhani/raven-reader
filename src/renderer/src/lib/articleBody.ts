// The reading pane's body pipeline: read language hints, sanitise, decorate code blocks, then
// (optionally) bionic reading. The order matters: hints live on markup the sanitiser would drop,
// decoration needs sanitised input, and bionic must not touch Raven's own code blocks.

import { toBionicHtml } from './bionic'
import { readCodeHints } from './codeHints'
import { decorateCodeBlocks } from './highlight'
import { sanitizeArticleHtml } from './sanitize'

export interface ArticleBodyOptions {
  bionic: boolean
  labels: { copy: string; scrollable: string }
}

const PLACEHOLDER = 'data-raven-code'

function withHints(html: string): string {
  if (!/<pre[\s>/]/i.test(html)) return html
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  readCodeHints(doc.body)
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

/** A focusable, scrollable `pre` needs a name; the text names it for assistive technology. */
function nameBlocks(html: string, scrollable: string): string {
  if (!html.includes('code-block')) return html
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  for (const pre of doc.body.querySelectorAll('.code-block > pre')) {
    pre.setAttribute('role', 'region')
    pre.setAttribute('aria-label', scrollable)
  }
  return doc.body.innerHTML
}

/** Article HTML ready for `v-html`: hints → sanitise → decorate → bionic. */
export function renderArticleBody(html: string, options: ArticleBodyOptions): string {
  if (!html) return ''
  const decorated = nameBlocks(
    decorateCodeBlocks(sanitizeArticleHtml(withHints(html)), { copy: options.labels.copy }),
    options.labels.scrollable
  )
  return options.bionic ? bionicAroundCode(decorated) : decorated
}
