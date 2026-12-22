// What a publisher's page puts around its story, removed so only the story is left. Readability
// finds the right part of the page but keeps furniture that sits inside it: a tooltip hidden by
// the site's own CSS, the topic links, the byline Raven already shows, a grid of other stories.
//
// Losing part of a story is worse than keeping some furniture, so each rule needs clear evidence:
// a role or element that is never prose, or two independent signs that agree.

import { bodyShowsImage, imageIdentity } from './leadImage'

/** Text this long is the story, not a label, a byline or a card's headline. */
const PROSE = 80
const CARD_TEXT = 200
const MIN_CARDS = 3

/** Never prose: hints and viewers a site's own CSS or script reveals, and lists of links. */
const NEVER_PROSE = '[role="tooltip"], dialog, template, nav'

// Names a section of other stories, in a class, id or label, or in its (English) heading.
const OTHER_STORIES =
  /\b(?:latest|related|recirc\w*|recommend\w*|trending|popular|(?:read|up) next|more (?:from|stories|articles|posts|news|on|in)|you (?:may|might)(?: also)? like)\b/i

const IMAGE_FILE = /\.(?:jpe?g|png|gif|webp|avif|svg)$/i
const TAXONOMY_PATH = /\/(?:category|categories|tag|tags|topic|topics)\//i
const RELATIVE_DATE =
  /^(?:(?:posted|published|updated)\s+)?(?:an?|\d+)\s+(?:second|minute|min|hour|hr|day|week|month|year)s?\s+ago$/i

const MEDIA = 'img, picture, video, audio, iframe, svg, canvas, object, embed, pre, table, input'

const textOf = (node: Node): string => (node.textContent ?? '').replace(/\s+/g, ' ').trim()

/** `latest-articles_section` and `RelatedStories` as words, so the pattern can use word edges. */
const asWords = (name: string): string =>
  name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ')

function linkedPath(link: Element, page: URL): string | null {
  try {
    const url = new URL(link.getAttribute('href') ?? '', page)
    return url.host === page.host && url.pathname !== '/' && !IMAGE_FILE.test(url.pathname)
      ? url.pathname
      : null
  } catch {
    return null
  }
}

// A card's story: a picture, a few words and a link to a page on the same site.
function cardStory(el: Element, page: URL): string | null {
  if (!el.querySelector('img') || textOf(el).length > CARD_TEXT) return null
  for (const link of el.querySelectorAll('a[href]')) {
    const path = linkedPath(link, page)
    if (path) return path
  }
  return null
}

function isCardGrid(el: Element, page: URL): boolean {
  if (el.children.length < MIN_CARDS) return false
  const stories = new Set<string>()
  for (const child of el.children) {
    const story = cardStory(child, page)
    if (!story) return false
    stories.add(story)
  }
  return stories.size >= MIN_CARDS
}

// The largest block that holds the grid and little else, such as its section with the heading.
function gridSection(grid: Element): Element {
  const own = textOf(grid).length
  let section = grid
  for (let p = grid.parentElement; p && !/^(?:body|main|article)$/i.test(p.nodeName);) {
    if (textOf(p).length - own > PROSE) break
    section = p
    p = p.parentElement
  }
  return section
}

function namesOtherStories(section: Element, grid: Element): boolean {
  const named = (el: Element): boolean =>
    ['class', 'id', 'aria-label'].some((name) =>
      OTHER_STORIES.test(asWords(el.getAttribute(name) ?? ''))
    )
  for (let el: Element | null = grid; el; el = el === section ? null : el.parentElement) {
    if (named(el)) return true
  }
  const heading =
    section.querySelector('h1, h2, h3, h4, h5, h6') ??
    (/^h[1-6]$/i.test(section.previousElementSibling?.nodeName ?? '')
      ? section.previousElementSibling
      : null)
  return heading !== null && OTHER_STORIES.test(textOf(heading))
}

function removeStoryGrids(doc: Document, page: URL): void {
  for (const grid of doc.body.querySelectorAll('div, section, ul, ol')) {
    if (!grid.isConnected || !isCardGrid(grid, page)) continue
    const section = gridSection(grid)
    if (!namesOtherStories(section, grid)) continue
    const before = section.previousElementSibling
    if (before && /^h[1-6]$/i.test(before.nodeName) && OTHER_STORIES.test(textOf(before))) {
      before.remove()
    }
    section.remove()
  }
}

/** Removes what is never part of the story from a parsed page, before Readability reads it. */
export function removeFurniture(doc: Document, pageUrl: string): void {
  for (const el of doc.querySelectorAll(NEVER_PROSE)) {
    const details = el.closest('details')
    el.remove()
    // A disclosure that only held a table of contents would be left as a label that opens nothing.
    if (details && textOf(details) === textOf(details.querySelector('summary') ?? details)) {
      details.remove()
    }
  }
  if (URL.canParse(pageUrl)) removeStoryGrids(doc, new URL(pageUrl))
}

const isEmpty = (el: Element): boolean =>
  !el.matches(MEDIA) && !el.querySelector(MEDIA) && textOf(el) === ''

// Removes an element and any wrapper that is left with nothing in it.
function prune(el: Element, root: Element): void {
  const parent = el.parentElement
  el.remove()
  if (parent && parent !== root && isEmpty(parent)) prune(parent, root)
}

function isTagRow(el: Element): boolean {
  const links = [...el.querySelectorAll('a[href]')]
  if (links.length === 0 || el.querySelector(MEDIA)) return false
  const linked = links.map(textOf).join('').replace(/\s/g, '')
  return (
    linked === textOf(el).replace(/\s/g, '') &&
    links.every((a) => TAXONOMY_PATH.test(a.getAttribute('href') ?? ''))
  )
}

function trimEnd(root: Element, end: 'firstElementChild' | 'lastElementChild'): void {
  const sibling = end === 'firstElementChild' ? 'previousSibling' : 'nextSibling'
  let el = root[end]
  while (el) {
    // Loose text beyond the element is the story's own edge.
    for (let n = el[sibling]; n; n = n[sibling]) if (textOf(n)) return
    if (isEmpty(el)) {
      el.remove()
      el = root[end]
    } else if (/^(?:div|section|article|main)$/i.test(el.nodeName)) {
      root = el
      el = root[end]
    } else return
  }
}

/**
 * Tidies the extracted story in place: before its first real paragraph, the byline and date Raven
 * shows itself and rows of category links; at either end, empty blocks and rules.
 */
export function tidyExtract(root: Element, authors: readonly string[]): void {
  const plain = (s: string): string =>
    s
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^by\s+/i, '')
      .toLowerCase()
  const names = new Set(authors.map(plain).filter(Boolean))
  for (const el of root.querySelectorAll('p, div, span, header, address, time, ul')) {
    if (!root.contains(el)) continue
    const text = textOf(el)
    if (text.length >= PROSE) {
      // A long wrapper holds the opening; a long block with no blocks in it is the opening.
      if (el.querySelector('p, div, header, ul')) continue
      break
    }
    if (!text || el.querySelector(MEDIA)) continue
    if (names.has(plain(text)) || RELATIVE_DATE.test(text) || isTagRow(el)) prune(el, root)
  }
  trimEnd(root, 'firstElementChild')
  trimEnd(root, 'lastElementChild')
}

/** A picture this small on the page is an icon, whatever the page says about it. */
const MIN_MAIN_IMAGE = 300

/**
 * The page's main picture, with its caption: the one its metadata names, when the page also shows
 * it outside its menus. A copy, taken before the page is cut down. Null when there is none.
 */
export function mainFigure(doc: Document, base: string): Element | null {
  const named = doc
    .querySelector('meta[property="og:image"], meta[name="og:image"], meta[name="twitter:image"]')
    ?.getAttribute('content')
  const target = named && imageIdentity(named, base)
  if (!target) return null
  for (const img of doc.body.querySelectorAll('img')) {
    if (img.closest('nav, footer, aside, dialog')) continue
    const width = Number(img.getAttribute('width') ?? '')
    if (width > 0 && width < MIN_MAIN_IMAGE) continue
    if (!bodyShowsImage(img.outerHTML, named, base)) continue
    const around = img.closest('figure')
    if (around && around.querySelectorAll('img').length === 1) {
      return withSource(around.cloneNode(true) as Element, named)
    }
    const figure = doc.createElement('figure')
    figure.append((img.closest('picture') ?? img).cloneNode(true))
    return withSource(figure, named)
  }
  return null
}

// A picture that loads late has a placeholder for an address until the page's script runs.
function withSource(figure: Element, address: string): Element {
  const img = figure.querySelector('img')
  const src = img?.getAttribute('src') ?? ''
  if (img && (!src || /^data:/i.test(src))) img.setAttribute('src', address)
  return figure
}
