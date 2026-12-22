// Compares a fetched page's story with the text its feed already carries, so Full article can say
// when the page has nothing more. By overlap rather than length: two texts of one length may be
// different texts, and a feed's copy often carries related links and a footer of its own.

/** Runs of characters rather than words, so text written without spaces compares too. */
const RUN = 12
const NEW_SHARE = 0.1
const NEW_CHARACTERS = 400
const NEW_IMAGES = 2
/** The footer line WordPress adds to a feed item is short; a real last paragraph may not be. */
const FOOTER_TEXT = 300

function parse(html: string): HTMLElement {
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  for (const el of body.querySelectorAll('script, style, noscript, template')) el.remove()
  return body
}

/** The length of an HTML fragment's visible text, with runs of whitespace counted once. */
export function textLength(html: string): number {
  return (parse(html).textContent ?? '').replace(/\s+/g, ' ').trim().length
}

/**
 * The length of a feed's own story: without its asides and the closing line that links back to
 * the article ("The post … first appeared on …"), which a page's story never has.
 */
export function feedStoryLength(html: string, articleUrl: string): number {
  const body = parse(html)
  for (const el of body.querySelectorAll('aside')) el.remove()
  const last = [...body.querySelectorAll('p')].at(-1)
  if (last && (last.textContent ?? '').length < FOOTER_TEXT) {
    const back = [...last.querySelectorAll('a[href]')].some(
      (a) => a.getAttribute('href')?.split(/[?#]/)[0] === articleUrl.split(/[?#]/)[0]
    )
    if (back) last.remove()
  }
  return (body.textContent ?? '').replace(/\s+/g, ' ').trim().length
}

const letters = (body: HTMLElement): string =>
  (body.textContent ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

function runs(text: string): Set<string> {
  const all = new Set<string>()
  for (let i = 0; i + RUN <= text.length; i++) all.add(text.slice(i, i + RUN))
  return all
}

/**
 * Whether a page's story has more to read than the feed's text. A deck or a caption isn't more;
 * a section is, however long the story, and so are pictures the feed left out.
 */
export function hasMore(pageHtml: string, feedHtml: string): boolean {
  const page = parse(pageHtml)
  const feed = parse(feedHtml)
  const images = (body: HTMLElement): number => body.querySelectorAll('img').length
  if (images(page) - images(feed) >= NEW_IMAGES) return true
  const read = runs(letters(page))
  const have = runs(letters(feed))
  let fresh = 0
  for (const run of read) if (!have.has(run)) fresh++
  return fresh >= NEW_CHARACTERS || fresh > read.size * NEW_SHARE
}
