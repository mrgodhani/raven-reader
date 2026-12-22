// What a publisher's page puts around its story, removed so only the story is left. Readability
// finds the right part of the page but keeps furniture that sits inside it: a tooltip hidden by
// the site's own CSS, the topic links, the byline Raven already shows, a grid of other stories.
//
// Losing part of a story is worse than keeping some furniture, so each rule needs clear evidence:
// a role or element that is never prose, or two independent signs that agree.

import { bodyShowsImage, imageIdentity, imageSources } from './leadImage'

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

/** A sign-up is a heading, a line or two and its small print. */
const SIGN_UP_TEXT = 600
const SMALL_PRINT = 'a[href*="privacy" i], a[href*="terms" i]'

const isPageRoot = (el: Element): boolean => /^(?:body|main|article)$/i.test(el.nodeName)

// Whether a block of the story's own prose sits in `el`, outside `except`. A form's terms aren't.
const hasProse = (el: Element, except?: Element): boolean =>
  [...el.querySelectorAll('p, div')].some(
    (block) =>
      !except?.contains(block) &&
      textOf(block).length >= PROSE &&
      !block.querySelector('p, div') &&
      !block.querySelector(SMALL_PRINT)
  )

// A newsletter sign-up: the field for an address, and the heading and line that go with it.
function removeSignUps(doc: Document): void {
  for (const field of doc.body.querySelectorAll('input[type="email"]')) {
    if (!field.isConnected) continue
    const form = field.closest('form')
    // Some sites wrap the whole page in one form.
    let block: Element =
      form && textOf(form).length <= SIGN_UP_TEXT && !hasProse(form) ? form : field
    for (let p = block.parentElement; p && !isPageRoot(p); p = p.parentElement) {
      if (
        textOf(p).length > SIGN_UP_TEXT ||
        p.querySelector('h1, figure, video, audio, iframe') ||
        hasProse(p, block)
      )
        break
      block = p
    }
    block.remove()
  }
}

const POPUP_BUTTON = '[role="button"][aria-haspopup], button[aria-haspopup]'

// A list in which every item is a button that opens a menu, such as topics to follow, and the line
// that introduces it. A word in a sentence can open a popup too, so only whole lists count.
function removeButtonLists(doc: Document): void {
  for (const list of doc.body.querySelectorAll('ul, ol')) {
    const items = [...list.children]
    const allButtons =
      items.length > 0 &&
      items.every((item) => {
        const button = item.querySelector(POPUP_BUTTON)
        return button !== null && !hasProse(item, button)
      })
    if (!allButtons) continue
    const around = list.parentElement
    const label = around ? textOf(around).length - textOf(list).length : 0
    const alone =
      around && !isPageRoot(around) && label <= CARD_TEXT && !around.querySelector('p, img, h1')
    if (alone) around.remove()
    else list.remove()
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
  removeSignUps(doc)
  removeButtonLists(doc)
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

/** A picture this small, by its own account, is a portrait or an icon. */
const SMALL_PICTURE = 120
/** How far into the story an author's card can come: after a standfirst, not after a section. */
const OPENING = 600
const CARD_BIO = 600
// Asked of a decoded address.
const NAMES_PORTRAIT =
  /(?:^|[^a-z])(?:avatars?|gravatar|authors?|profiles?|headshots?|bylines?)(?:[^a-z]|$)/i

const plain = (s: string): string =>
  s
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^by\s+/i, '')
    .toLowerCase()

function decoded(address: string): string {
  try {
    return decodeURIComponent(address)
  } catch {
    return address
  }
}

function isSmall(img: Element): boolean {
  const own = Number(img.getAttribute('width'))
  if (own > 0) return own <= SMALL_PICTURE
  return imageSources(img).some((source) => {
    const asked = /[?&](?:w|width|s|size)=(\d+)(?:&|$)/i.exec(source)?.[1]
    return asked !== undefined && Number(asked) <= SMALL_PICTURE
  })
}

// The author's portrait, and the byline and biography beside it, above the story. Two signs: the
// picture is small, and it carries the author's name or an address that says it is a portrait.
function removeAuthorCards(root: Element, names: ReadonlySet<string>): void {
  const nameWords = [...names].flatMap((name) => name.split(' ')).filter((w) => w.length > 2)
  const isBio = (text: string): boolean => {
    const words = new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    // Readability can drop the name a biography starts with, leaving "is a reporter who…".
    return nameWords.some((w) => words.has(w)) || /^\p{Ll}/u.test(text)
  }
  for (const img of root.querySelectorAll('img')) {
    const before = root.ownerDocument.createRange()
    before.setStart(root, 0)
    before.setEndBefore(img)
    if (textOf(before.cloneContents()).length > OPENING) return
    const named = names.has(plain(img.getAttribute('alt') ?? ''))
    if (!isSmall(img) || !(named || imageSources(img).some((s) => NAMES_PORTRAIT.test(decoded(s)))))
      continue
    let card: Element = img.closest('picture') ?? img
    for (let p = card.parentElement; p && p !== root; p = p.parentElement) {
      const text = textOf(p)
      const paragraphs = [...p.querySelectorAll('p')].map(textOf).filter((t) => t.length >= PROSE)
      if (text.length > CARD_BIO || p.querySelectorAll('img').length > 1) break
      if (p.querySelector('h1, h2, h3, h4, h5, h6')) break
      if (paragraphs.length > 1 || !paragraphs.every(isBio)) break
      if (paragraphs.length === 0 && text.length >= PROSE) break
      card = p
    }
    prune(card, root)
  }
}

/** "By" with the author's name run on, or with nothing after it once Readability took the name. */
const isByline = (text: string, names: ReadonlySet<string>): boolean =>
  names.has(plain(text)) || /^by:?$/i.test(text) || names.has(plain(text.replace(/^by/i, '')))

/** A standfirst can be shorter than a paragraph; a line this short may be said twice on purpose. */
const STANDFIRST = 40

const DAY = 24 * 60 * 60 * 1000
/** Room for "Published on" in any language, not for a sentence. */
const DATE_LABEL = 24

// A line that only gives the date the article was published, which Raven shows itself.
function isOwnDate(el: Element, names: ReadonlySet<string>, published: number): boolean {
  const times = el.matches('time') ? [el] : [...el.querySelectorAll('time')]
  if (times.length === 0) return false
  // A time inside a sentence is the sentence's.
  if (el.matches('time, span')) {
    const parent = el.parentElement
    const loose = parent && [...parent.childNodes].some((n) => n.nodeType === 3 && textOf(n))
    if (parent?.matches('p, li') && loose) return false
  }
  const own = times.every((time) => {
    const at = Date.parse(time.getAttribute('datetime') ?? textOf(time))
    return Math.abs(at - published) <= DAY
  })
  if (!own) return false
  let rest = textOf(el).toLowerCase()
  for (const known of [...times.map((t) => textOf(t).toLowerCase()), ...names]) {
    rest = rest.replace(known, '')
  }
  return rest.trim().length <= DATE_LABEL
}

export interface PageFacts {
  /** When the article was published, as an ISO date. */
  published?: string
}

/**
 * Tidies the extracted story in place: before its first real paragraph, the author's card, byline
 * and date Raven shows itself, a standfirst given twice and rows of category links; at either end,
 * empty blocks and rules.
 */
export function tidyExtract(
  root: Element,
  authors: readonly string[],
  { published = '' }: PageFacts = {}
): void {
  const names = new Set(authors.map(plain).filter(Boolean))
  const publishedAt = Date.parse(published)
  removeAuthorCards(root, names)
  const blocks = [...root.querySelectorAll('p, div, span, header, address, time, ul')]
  const isLeaf = (el: Element): boolean => !el.querySelector('p, div, header, ul')
  // The same words in the next block that isn't a label: a standfirst for phones and for desktops.
  // Side by side they are the story's own, as a refrain is.
  const saidAgain = (el: Element, text: string): boolean => {
    const next = blocks
      .slice(blocks.indexOf(el) + 1)
      .find((b) => !el.contains(b) && isLeaf(b) && textOf(b).length >= STANDFIRST)
    return next !== undefined && textOf(next) === text && next.parentElement !== el.parentElement
  }
  let standfirst: string | null = null
  for (const el of blocks) {
    if (!root.contains(el)) continue
    const text = textOf(el)
    if (text.length >= STANDFIRST && isLeaf(el)) {
      if (standfirst === text) {
        prune(el, root)
        continue
      }
      if (standfirst === null && saidAgain(el, text)) {
        standfirst = text
        continue
      }
    }
    if (text.length >= PROSE) {
      // A long wrapper holds the opening; a long block with no blocks in it is the opening.
      if (isLeaf(el)) break
      continue
    }
    if (!text || el.querySelector(MEDIA)) continue
    if (
      isByline(text, names) ||
      RELATIVE_DATE.test(text) ||
      isTagRow(el) ||
      isOwnDate(el, names, publishedAt)
    ) {
      prune(el, root)
    }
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
