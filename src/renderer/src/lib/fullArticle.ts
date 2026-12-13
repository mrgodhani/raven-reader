// Full article: fetches an article's own web page and keeps only its readable text. The page is
// untrusted HTML from the open web. It is fetched by the main process (guarded, capped), parsed
// here with DOMParser, which builds an inert document (no script runs, nothing loads), reduced by
// Readability, and sanitised before anything is handed back.
import { Readability } from '@mozilla/readability'
import { isHttpStatus, type CodedError } from '@shared/errors'
import type { Article } from '@shared/types'
import { isSafeExternalUrl } from '@shared/url'
import { bridge } from './bridge/port'
import type { Fetcher } from './discovery'
import { readCodeHints } from './codeHints'
import { sanitizeArticleHtml } from './sanitize'

export type FullArticleResult = { ok: true; html: string } | { ok: false; error: CodedError }

/** The most full text one article may keep, the same cap the library applies when saving. */
export const MAX_FULL_ARTICLE = 2 * 1024 * 1024

/** Less text than this isn't an article, whatever Readability thinks. */
const MIN_TEXT = 200

const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml'])

// A response with no content type counts as a page only if it starts like one.
const LOOKS_LIKE_HTML = /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html|head|body)\b/i

const fail = (error: CodedError): FullArticleResult => ({ ok: false, error })

function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

/** The length of an HTML fragment's visible text, with runs of whitespace counted once. */
function textLength(html: string): number {
  const doc = parseHtml(html)
  for (const el of doc.querySelectorAll('script, style, noscript, template')) el.remove()
  return (doc.body?.textContent ?? '').replace(/\s+/g, ' ').trim().length
}

function resolve(value: string, base: string): string {
  try {
    return new URL(value, base).href
  } catch {
    return value
  }
}

// The address relative ones are resolved against: the page's own `<base>` if it gives a web
// address, else the address the page was finally served from.
function baseAddress(doc: Document, pageUrl: string): string {
  const declared = doc.querySelector('base[href]')?.getAttribute('href')
  if (declared) {
    const base = resolve(declared, pageUrl)
    if (isSafeExternalUrl(base)) return base
  }
  return pageUrl
}

// Points the document's base at `base`, so Readability's own fixes (lazy images, relative
// addresses) resolve against the page's address rather than the app's. Inert: nothing loads.
function setBase(doc: Document, base: string): void {
  for (const el of doc.querySelectorAll('base')) el.remove()
  const el = doc.createElement('base')
  el.setAttribute('href', base)
  doc.head.prepend(el)
}

const SRCSET_ENTRY = /^(\S+)(\s+.*)?$/

function absoluteSrcset(srcset: string, base: string): string {
  return srcset
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const m = SRCSET_ENTRY.exec(entry)
      return m ? resolve(m[1], base) + (m[2] ?? '') : entry
    })
    .join(', ')
}

// Makes every link, image and media address absolute, whatever Readability did or didn't fix.
function absolutise(root: Element, base: string): void {
  for (const el of root.querySelectorAll('[href]')) {
    el.setAttribute('href', resolve(el.getAttribute('href') ?? '', base))
  }
  for (const attr of ['src', 'poster']) {
    for (const el of root.querySelectorAll(`[${attr}]`)) {
      el.setAttribute(attr, resolve(el.getAttribute(attr) ?? '', base))
    }
  }
  for (const el of root.querySelectorAll('[srcset]')) {
    el.setAttribute('srcset', absoluteSrcset(el.getAttribute('srcset') ?? '', base))
  }
}

function isPage(contentType: string, body: string): boolean {
  return contentType ? HTML_TYPES.has(contentType) : LOOKS_LIKE_HTML.test(body)
}

// The page's readable body, sanitised, or null when Readability finds none.
function extract(html: string, pageUrl: string): string | null {
  const doc = parseHtml(html)
  const base = baseAddress(doc, pageUrl)
  setBase(doc, base)
  // Readability drops classes, where most language hints live, so they're read first.
  readCodeHints(doc)
  const content = new Readability<Element>(doc, { serializer: (node) => node as Element }).parse()
    ?.content
  if (!content) return null
  absolutise(content, base)
  return sanitizeArticleHtml(content.innerHTML)
}

/** Fetches an article's page and returns its readable body, sanitised and with absolute addresses. */
export async function fetchFullArticle(
  article: Pick<Article, 'url' | 'contentHtml'>,
  deps: { fetchText: Fetcher } = {
    // Asked at call time, so a preview or test that swaps the bridge is heard.
    fetchText: (url, options) => bridge().net.fetchText(url, options)
  }
): Promise<FullArticleResult> {
  // The address came from a feed, not from the reader, so it never gets allowPrivate.
  if (!isSafeExternalUrl(article.url)) return fail({ code: 'not-web-address' })
  try {
    const res = await deps.fetchText(article.url, { expect: 'page' })
    if (!res.ok) {
      if (res.error) return fail(res.error)
      return fail(
        isHttpStatus(res.status) ? { code: 'http', status: res.status } : { code: 'network' }
      )
    }
    if (!isPage(res.contentType, res.body)) return fail({ code: 'not-a-page' })

    const pageUrl = isSafeExternalUrl(res.url) ? res.url : article.url
    const html = extract(res.body, pageUrl)
    const length = html === null ? 0 : textLength(html)
    if (html === null || length < MIN_TEXT || length < textLength(article.contentHtml)) {
      // A cut-off page may simply have lost its article to the size cap.
      return fail({ code: res.truncated ? 'too-large' : 'no-article' })
    }
    if (html.length > MAX_FULL_ARTICLE) return fail({ code: 'too-large' })
    return { ok: true, html }
  } catch (error) {
    // Fetching reports failures as data, so a throw means the check itself broke.
    console.warn('Couldn’t fetch the full article', error)
    return fail({ code: 'check-failed' })
  }
}
