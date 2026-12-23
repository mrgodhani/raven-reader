// @vitest-environment jsdom
import { Readability } from '@mozilla/readability'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Article, FetchOptions, FetchResult } from '@shared/types'
import { MAX_FULL_ARTICLE, fetchFullArticle } from './fullArticle'

const pages = import.meta.glob<string>('./__fixtures__/pages/*.html', {
  query: '?raw',
  import: 'default',
  eager: true
})
const page = (name: string): string => {
  const html = pages[`./__fixtures__/pages/${name}.html`]
  if (html === undefined) throw new Error(`No page fixture ${name}`)
  return html
}

const PAGE_URL = 'https://example.com/blog/2026/post.html'

function served(body: string, extra: Partial<FetchResult> = {}): FetchResult {
  return {
    ok: true,
    status: 200,
    url: PAGE_URL,
    contentType: 'text/html',
    body,
    ...extra
  }
}

function stub(result: FetchResult | (() => Promise<FetchResult>)) {
  return vi.fn<(url: string, options?: FetchOptions) => Promise<FetchResult>>(async () =>
    typeof result === 'function' ? result() : result
  )
}

const excerpt: Pick<Article, 'url' | 'contentHtml' | 'author'> &
  Partial<Pick<Article, 'publishedAt'>> = {
  url: PAGE_URL,
  contentHtml: '<p>A short excerpt.</p>'
}

async function extract(
  html: string,
  extra: Partial<FetchResult> = {},
  article = excerpt
): Promise<string> {
  const result = await fetchFullArticle(article, { fetchText: stub(served(html, extra)) })
  if (!result.ok || result.html === null) {
    throw new Error(`Expected an article, got ${JSON.stringify(result)}`)
  }
  return result.html
}

function dom(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  return root
}

const words = (html: string): string => (dom(html).textContent ?? '').replace(/\s+/g, ' ')

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__ravenPwned
})

describe('Readability and language hints', () => {
  // The spec's first open question: does a data-lang written before extraction survive it?
  // Recorded here so a Readability upgrade that changes the answer fails loudly.
  it('keeps data-lang on pre through extraction', () => {
    const doc = new DOMParser().parseFromString(page('docs'), 'text/html')
    for (const pre of doc.querySelectorAll('pre')) pre.setAttribute('data-lang', 'javascript')
    const content = new Readability(doc).parse()?.content ?? ''
    const pres = dom(content).querySelectorAll('pre')
    expect(pres.length).toBe(4)
    for (const pre of pres) expect(pre.getAttribute('data-lang')).toBe('javascript')
  })
})

describe('fetchFullArticle: fetching', () => {
  it('keeps a table with its headers, merged cells and alignment', async () => {
    const prose =
      '<p>' + 'A long paragraph about browsers, dates and toolbars. '.repeat(12) + '</p>'
    const html =
      `<html><body><article><h1>T</h1>${prose}<table><thead><tr><th>Device</th>` +
      '<th style="text-align:right">Height</th></tr></thead><tbody><tr><td>iPhone</td>' +
      '<td align="right">659</td></tr><tr><td colspan="2">Same elsewhere</td></tr></tbody></table>' +
      `${prose}</article></body></html>`
    const result = await fetchFullArticle(excerpt, { fetchText: stub(served(html)) })
    if (!result.ok || !result.html) throw new Error('expected an article')
    const body = new DOMParser().parseFromString(result.html, 'text/html').body
    expect(body.querySelectorAll('table th')).toHaveLength(2)
    expect(body.querySelectorAll('[data-align="right"]')).toHaveLength(2)
    expect(body.querySelector('td[colspan="2"]')!.textContent).toBe('Same elsewhere')
  })

  it('asks for a page, never with allowPrivate', async () => {
    const fetchText = stub(served(page('blog')))
    await fetchFullArticle(excerpt, { fetchText })
    expect(fetchText).toHaveBeenCalledTimes(1)
    const [url, options] = fetchText.mock.calls[0]
    expect(url).toBe(PAGE_URL)
    expect(options?.expect).toBe('page')
    expect(options).not.toHaveProperty('allowPrivate')
  })

  it('refuses an address that is not a web address, without fetching', async () => {
    const fetchText = stub(served(page('blog')))
    for (const url of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'not a url']) {
      const result = await fetchFullArticle({ url, contentHtml: '' }, { fetchText })
      expect(result).toEqual({ ok: false, error: { code: 'not-web-address' } })
    }
    expect(fetchText).not.toHaveBeenCalled()
  })

  it('passes fetch errors through unchanged', async () => {
    for (const code of ['timeout', 'network', 'private-network', 'too-many-redirects'] as const) {
      const error = { code }
      const result = await fetchFullArticle(excerpt, {
        fetchText: stub({ ok: false, status: 0, url: PAGE_URL, contentType: '', body: '', error })
      })
      expect(result).toEqual({ ok: false, error })
    }
  })

  it('reports an HTTP error status as http with its status', async () => {
    const result = await fetchFullArticle(excerpt, {
      fetchText: stub(served('<p>Not found</p>', { ok: false, status: 404 }))
    })
    expect(result).toEqual({ ok: false, error: { code: 'http', status: 404 } })
  })

  it('says a page is behind a human check rather than giving its status', async () => {
    const error = { code: 'human-check' } as const
    const result = await fetchFullArticle(excerpt, {
      fetchText: stub(served('<p>Just a moment</p>', { ok: false, status: 403, error }))
    })
    expect(result).toEqual({ ok: false, error })
  })

  it('reports a failed fetch with no reason as a network error', async () => {
    const result = await fetchFullArticle(excerpt, {
      fetchText: stub({ ok: false, status: 0, url: PAGE_URL, contentType: '', body: '' })
    })
    expect(result).toEqual({ ok: false, error: { code: 'network' } })
  })

  it('reports a fetch that throws as check-failed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await fetchFullArticle(excerpt, {
      fetchText: stub(() => Promise.reject(new Error('bridge gone')))
    })
    expect(result).toEqual({ ok: false, error: { code: 'check-failed' } })
  })
})

describe('fetchFullArticle: what counts as an article', () => {
  it.each([
    'application/json',
    'application/pdf',
    'image/png',
    'application/rss+xml',
    'text/plain'
  ])('returns not-a-page for %s', async (contentType) => {
    const result = await fetchFullArticle(excerpt, {
      fetchText: stub(served(page('blog'), { contentType }))
    })
    expect(result).toEqual({ ok: false, error: { code: 'not-a-page' } })
  })

  it('accepts XHTML', async () => {
    const html = await extract(page('blog'), { contentType: 'application/xhtml+xml' })
    expect(words(html)).toContain('paper notebook')
  })

  it('accepts an untyped response only when it looks like HTML', async () => {
    expect(words(await extract(page('blog'), { contentType: '' }))).toContain('paper notebook')
    const result = await fetchFullArticle(excerpt, {
      fetchText: stub(served('{"title": "not html"}', { contentType: '' }))
    })
    expect(result).toEqual({ ok: false, error: { code: 'not-a-page' } })
  })

  it('returns no-article for a page that needs JavaScript', async () => {
    const shell =
      '<!doctype html><html><head><title>App</title></head><body><div id="root"></div>' +
      '<script src="/app.js"></script></body></html>'
    const result = await fetchFullArticle(excerpt, { fetchText: stub(served(shell)) })
    expect(result).toEqual({ ok: false, error: { code: 'no-article' } })
  })

  it('returns no-article when the text is under 200 characters', async () => {
    const short =
      '<!doctype html><html><body><article><p>Only a sentence or two of text here, ' +
      'which is not enough to be worth calling an article.</p></article></body></html>'
    const result = await fetchFullArticle(
      { url: PAGE_URL, contentHtml: '' },
      { fetchText: stub(served(short)) }
    )
    expect(result).toEqual({ ok: false, error: { code: 'no-article' } })
  })

  it('returns no-article when the text is shorter than the feed’s own', async () => {
    const feedText = `<p>${'The feed already carries a long version of this story. '.repeat(40)}</p>`
    const result = await fetchFullArticle(
      { url: PAGE_URL, contentHtml: feedText },
      { fetchText: stub(served(page('blog'))) }
    )
    expect(result).toEqual({ ok: false, error: { code: 'no-article' } })
  })

  it('returns too-large for a truncated page with no article', async () => {
    const result = await fetchFullArticle(excerpt, {
      fetchText: stub(served('<!doctype html><html><body><div>', { truncated: true }))
    })
    expect(result).toEqual({ ok: false, error: { code: 'too-large' } })
  })

  it('keeps a truncated page that still has an article', async () => {
    const html = await extract(page('blog'), { truncated: true })
    expect(words(html)).toContain('thinking slowly')
  })

  // Parses and runs Readability over 2.2 MB in jsdom: about a second alone, but well past the
  // default 5 s on a CI runner busy with the rest of the suite.
  it('returns too-large when the article is over 2 MB', { timeout: 30_000 }, async () => {
    const para = `<p>${'All work and no play makes for a very long article indeed. '.repeat(200)}</p>`
    const body = `<!doctype html><html><body><article>${para.repeat(
      Math.ceil((MAX_FULL_ARTICLE * 1.1) / para.length)
    )}</article></body></html>`
    const result = await fetchFullArticle(excerpt, { fetchText: stub(served(body)) })
    expect(result).toEqual({ ok: false, error: { code: 'too-large' } })
  })
})

describe('fetchFullArticle: page fixtures', () => {
  it('extracts a blog post without its menu, sidebar, sponsor or comments', async () => {
    const text = words(await extract(page('blog')))
    expect(text).toContain('the slowness is the point')
    expect(text).toContain('What goes in it')
    expect(text).toContain('does that job better than anything with a battery')
    for (const marker of ['COMMENT-MARKER', 'SIDEBAR-MARKER', 'SPONSOR-MARKER', 'FOOTER-MARKER']) {
      expect(text).not.toContain(marker)
    }
    expect(text).not.toContain('Archive of every post')
  })

  it('extracts a news story from a page with heavy chrome', async () => {
    const html = await extract(page('news'))
    const text = words(html)
    expect(text).toContain('twelve kilometres of protected cycle lanes')
    expect(text).toContain('Work is due to begin in September')
    for (const marker of [
      'NAV-MARKER',
      'COOKIE-MARKER',
      'ADVERT-MARKER',
      'RELATED-MARKER',
      'TRENDING-MARKER',
      'NEWSLETTER-MARKER',
      'SHARE-MARKER',
      'COMMENT-MARKER',
      'FOOTER-MARKER'
    ]) {
      expect(text).not.toContain(marker)
    }
    expect(dom(html).querySelector('img')?.getAttribute('src')).toBe(
      'https://example.com/media/2026/05/cycle-lane.jpg'
    )
  })

  it('extracts a docs page with its code and language hints', async () => {
    const html = await extract(page('docs'))
    const root = dom(html)
    const text = words(html)
    expect(text).toContain('readline module wraps a stream')
    for (const marker of ['NAV-MARKER', 'SIDEBAR-MARKER', 'PAGER-MARKER', 'FOOTER-MARKER']) {
      expect(text).not.toContain(marker)
    }
    const pres = [...root.querySelectorAll('pre')]
    expect(pres.map((pre) => pre.getAttribute('data-lang'))).toEqual([
      'javascript',
      'python',
      'ruby',
      null
    ])
    // Code keeps its exact text, indentation and line breaks.
    expect(pres[1].textContent).toBe(
      'with open(path) as f:\n    for line in f:\n        print(line.rstrip("\\n"))'
    )
    expect(pres[0].textContent).toContain('for await (const line of rl) {\n  console.log(line)\n}')
  })

  it('loads lazy images and makes their addresses absolute', async () => {
    const root = dom(await extract(page('lazy-images')))
    const imgs = [...root.querySelectorAll('img')]
    const ridge = imgs.find((img) => img.getAttribute('alt') === 'The ridge above the hut')
    expect(ridge?.getAttribute('src')).toBe('https://example.com/photos/ridge.jpg')
    expect(ridge?.getAttribute('srcset')).toBe(
      'https://example.com/photos/ridge-800.jpg 800w, https://example.com/photos/ridge-1600.jpg 1600w'
    )
    const lake = imgs.find((img) => img.getAttribute('alt') === 'The lake at dawn')
    expect(lake?.getAttribute('src')).toBe('https://example.com/photos/lake.jpg')
    const source = root.querySelector('picture source')
    expect(source?.getAttribute('srcset')).toBe(
      'https://example.com/photos/forest.webp 1x, https://example.com/photos/forest@2x.webp 2x'
    )
    for (const img of imgs) expect(img.getAttribute('src')).toMatch(/^https:\/\/example\.com\//)
  })

  it('makes links, images and srcset absolute against the final address', async () => {
    const finalUrl = 'https://www.example.com/blog/2026/notes/relative.html'
    const root = dom(await extract(page('relative-links'), { url: finalUrl }))
    const hrefs = [...root.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual([
      'https://www.example.com/blog/2026/about.html',
      'https://www.example.com/archive/',
      'https://www.example.com/blog/2026/notes/sibling.html',
      'https://cdn.example.net/files/guide.pdf',
      'https://www.example.com/blog/2026/notes/relative.html#later',
      'https://other.example.org/page'
    ])
    const img = root.querySelector('img')
    expect(img?.getAttribute('src')).toBe(
      'https://www.example.com/blog/2026/notes/images/diagram.png'
    )
    expect(img?.getAttribute('srcset')).toBe(
      'https://www.example.com/blog/2026/notes/images/diagram.png 1x, ' +
        'https://www.example.com/blog/2026/notes/images/diagram@2x.png 2x'
    )
  })

  it('keeps a srcset address that holds commas, as a CDN transform does', async () => {
    const cdn =
      'https://res.cloudinary.com/x/image/fetch/f_auto,q_80/w_400/https://files.example/a.png'
    const srcset = `${cdn} 400w,\n${cdn.replace('w_400', 'w_800')} 800w`
    const body = `<p>${'A long enough paragraph of article text. '.repeat(20)}</p>`
    const html = `<html><head><title>T</title></head><body><article><h1>T</h1>${body}<figure><img src="${cdn}" srcset="${srcset}" sizes="100vw" alt="A figure"></figure>${body}</article></body></html>`
    const img = dom(await extract(html)).querySelector('img')
    expect(img?.getAttribute('srcset')).toBe(`${cdn} 400w, ${cdn.replace('w_400', 'w_800')} 800w`)
  })

  it('honours the page’s own base address', async () => {
    const withBase = page('relative-links').replace(
      '<head>',
      '<head><base href="https://static.example.com/site/" />'
    )
    const root = dom(await extract(withBase))
    expect(root.querySelector('a')?.getAttribute('href')).toBe(
      'https://static.example.com/about.html'
    )
    expect(root.querySelector('img')?.getAttribute('src')).toBe(
      'https://static.example.com/site/images/diagram.png'
    )
  })

  it('falls back to the article address when the fetch reports none', async () => {
    const root = dom(await extract(page('relative-links'), { url: '' }))
    expect(root.querySelector('a')?.getAttribute('href')).toBe(
      'https://example.com/blog/about.html'
    )
  })
})

describe('fetchFullArticle: page furniture on real templates', () => {
  it('leaves out the kicker, its tooltip, the topic links and the photo viewer', async () => {
    const text = words(await extract(page('kicker-topics')))
    expect(text).toContain('one very determined inland lake')
    expect(text).toContain('sailing whatever they have made across the bay')
    expect(text).not.toMatch(/[A-Z]+-MARKER/)
  })

  it('leaves out the repeated byline and the grid of other stories', async () => {
    const html = await extract(page('byline-latest'), {}, { ...excerpt, author: 'Robin Vale' })
    const text = words(html)
    expect(text).toContain('Bread may be getting cheaper')
    expect(text).toContain('a secret about the coming winter')
    expect(text).not.toMatch(/[A-Z]+-MARKER|hours ago/)
    // The author’s name inside the story is the story’s own.
    expect(text.match(/Robin Vale/g)).toHaveLength(1)
    expect(dom(html).querySelectorAll('img')).toHaveLength(1)
    expect(dom(html).querySelector('hr')).toBeNull()
  })
})

describe('fetchFullArticle: a page made for phones and desktops at once', () => {
  it('shows each picture once, without the author’s card, date or follow buttons', async () => {
    const html = await extract(
      page('twin-pictures'),
      {},
      { ...excerpt, author: 'Robin Vale', publishedAt: '2026-12-22T15:19:00Z' }
    )
    const sources = [...dom(html).querySelectorAll('img')].map((img) => img.getAttribute('src'))
    expect(sources).toEqual([
      'https://example.com/i/harbour.jpg?crop=0%2C0%2C100%2C100&w=2400',
      'https://example.com/i/winch.jpg?crop=0%2C0%2C100%2C100&w=2400'
    ])
    const text = words(html)
    expect(text.match(/promises made about the breakwater/g)).toHaveLength(1)
    expect(text).toContain('The winch costs')
    expect(text).toContain('back before the tide turned')
    expect(text).not.toMatch(/[A-Z]+-MARKER|Robin Vale|Dec 22/)
  })
})

describe('fetchFullArticle: the page’s main picture', () => {
  const story = `<p>${'A long enough paragraph of article text, with commas, to be read. '.repeat(20)}</p>`
  const withHero = (hero: string, inStory = ''): string =>
    `<html><head><title>T</title><meta property="og:image" content="/i/hero.jpg?w=1200"></head>
     <body>${hero}<div><article>${inStory}${story}</article></div></body></html>`

  it('puts back the picture and caption the extraction dropped', async () => {
    const hero =
      '<div><figure><img src="/i/hero-1024x683.jpg" alt="A hull"><figcaption>By a gull</figcaption></figure></div>'
    const root = dom(await extract(withHero(hero)))
    const first = root.firstElementChild
    expect(first?.nodeName).toBe('FIGURE')
    expect(first?.querySelector('img')?.getAttribute('src')).toBe(
      'https://example.com/i/hero-1024x683.jpg'
    )
    expect(first?.querySelector('img')?.getAttribute('alt')).toBe('A hull')
    expect(first?.querySelector('figcaption')?.textContent).toBe('By a gull')
    expect(root.querySelectorAll('img')).toHaveLength(1)
  })

  it('shows it once when the story already has it', async () => {
    const root = dom(await extract(withHero('', '<figure><img src="/i/hero.jpg" alt=""></figure>')))
    expect(root.querySelectorAll('img')).toHaveLength(1)
  })

  it('adds no picture the page only names, or shows in its menu, footer or as an icon', async () => {
    for (const hero of [
      '',
      '<nav><img src="/i/hero.jpg"></nav>',
      '<footer><img src="/i/hero.jpg"></footer>',
      '<div><img src="/i/hero.jpg" width="48" height="48"></div>'
    ]) {
      expect(dom(await extract(withHero(hero))).querySelector('img')).toBeNull()
    }
  })

  it('uses the page’s own address for a picture that loads late', async () => {
    const hero = '<div><img src="data:image/gif;base64,R0lG" data-src="/i/hero.jpg" alt=""></div>'
    const img = dom(await extract(withHero(hero))).querySelector('img')
    expect(img?.getAttribute('src')).toBe('https://example.com/i/hero.jpg?w=1200')
  })
})

describe('fetchFullArticle: against the feed’s own text', () => {
  const sentence = (n: number): string =>
    `Sentence number ${n} says that boat ${n * 7} sailed past marker ${n * 13} before noon.`
  const paras = (from: number, to: number): string =>
    Array.from(
      { length: to - from },
      (_, i) => `<p>${sentence(from + i)} ${sentence(from + i + 500)}</p>`
    ).join('')
  const pageOf = (body: string): string =>
    `<html><head><title>T</title></head><body><article>${body}</article></body></html>`
  const read = (body: string, contentHtml: string) =>
    fetchFullArticle({ url: PAGE_URL, contentHtml }, { fetchText: stub(served(pageOf(body))) })

  it('says there is nothing more when the feed already has the page’s text', async () => {
    expect(await read(paras(0, 20), paras(0, 20))).toEqual({ ok: true, html: null })
  })

  it('is not misled by the related links and footer a feed adds', async () => {
    const extras =
      '<aside><p>More on boats</p><ul><li><a href="/a/">A long headline about another boat entirely</a></li></ul></aside>' +
      '<p>The post <a href="https://example.com/blog/2026/post.html">T</a> first appeared on <a href="https://example.com">Example</a>.</p>'
    expect(await read(paras(0, 20), paras(0, 20) + extras)).toEqual({ ok: true, html: null })
  })

  it('counts a deck or a caption as nothing more', async () => {
    const deck = '<p>A short standfirst about fifteen boats.</p>'
    expect(await read(deck + paras(0, 20), paras(0, 20))).toEqual({ ok: true, html: null })
  })

  it('compares text written without spaces', async () => {
    const story = (n: number): string =>
      `<p>${Array.from({ length: n }, (_, i) => `港の${i}番目の船は、正午までに${i * 7}番の浮標を通り過ぎた。`).join('')}</p>`
    expect(await read(story(40), story(40))).toEqual({ ok: true, html: null })
    expect((await read(story(80), story(20))) as { html: string }).toHaveProperty(
      'html',
      expect.any(String)
    )
  })

  it('shows the page when it has a section the feed left out, however long the story', async () => {
    const section =
      '<h2>What the harbour master says</h2>' +
      '<p>Nobody asked the harbour master, who keeps a ledger in pencil and has opinions about all of it. The tide tables are wrong by a quarter of an hour, she says, and have been since the new breakwater went in.</p>' +
      '<p>Her own corrections are taped inside the office window, where visiting skippers copy them on to the backs of envelopes. She would rather they bought a chart, but a chart cannot tell you which mooring drags in a westerly.</p>' +
      '<p>Asked whether the lab will change anything, she looks at the water for a while, then goes back to sharpening her pencil and mentions rain.</p>'
    const result = await read(paras(0, 200) + section, paras(0, 200))
    expect(result.ok && result.html).toContain('sharpening her pencil')
  })

  it('shows the page when it has pictures the feed left out', async () => {
    const pictures =
      '<figure><img src="/i/a.jpg" alt=""></figure><figure><img src="/i/b.jpg" alt=""></figure>'
    const result = await read(paras(0, 10) + pictures + paras(10, 20), paras(0, 20))
    expect(result.ok && result.html).toContain('/i/b.jpg')
  })

  it('takes a page a little shorter than the feed when its text is new', async () => {
    const result = await read(paras(100, 118), paras(0, 20))
    expect(result.ok && result.html).toContain(sentence(100))
  })

  it('still refuses a page with much less text than the feed', async () => {
    expect(await read(paras(100, 105), paras(0, 20))).toEqual({
      ok: false,
      error: { code: 'no-article' }
    })
  })
})

describe('fetchFullArticle: a hostile page', () => {
  it('yields no script, form, iframe, handler or inline style', async () => {
    const html = await extract(page('hostile'))
    const root = dom(html)
    expect(words(html)).toContain('A careful reader should see the words')
    expect(
      root.querySelector('script, style, link, meta, form, input, button, iframe, object, embed')
    ).toBeNull()
    for (const el of root.querySelectorAll('*')) {
      for (const attr of el.attributes) {
        expect(attr.name).not.toMatch(/^on/i)
        expect(attr.name).not.toBe('style')
        expect(attr.name).not.toBe('srcdoc')
        expect(attr.value).not.toMatch(/^\s*(?:javascript|data:text)/i)
      }
    }
    expect(html).not.toMatch(/javascript:/i)
    expect(html).not.toContain('evil.example/payload')
  })

  it('runs nothing while it is fetched and parsed', async () => {
    await extract(page('hostile'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect((window as unknown as Record<string, unknown>).__ravenPwned).toBeUndefined()
  })

  // The test window doesn't run scripts, so the body is also rendered in a window that does, the
  // way the reading pane's v-html would, and poked with every event its handlers listened for.
  // The unsanitised page is the control: in the same window it does run.
  it('runs nothing when its body is rendered in a window that runs scripts', async () => {
    const html = await extract(page('hostile'))
    expect(await pwnedWhenRendered(page('hostile'))).toBeDefined()
    expect(await pwnedWhenRendered(html)).toBeUndefined()
  })
})

type ScriptWindow = Window & {
  __ravenPwned?: unknown
  Event: typeof Event
  close(): void
}
type JsdomClass = new (
  html: string,
  options: { runScripts: 'dangerously'; url: string }
) => { window: ScriptWindow }

// Vitest's jsdom environment exposes its JSDOM instance as `jsdom`; its class builds the window.
async function pwnedWhenRendered(html: string): Promise<unknown> {
  const JSDOM = (globalThis as unknown as { jsdom: { constructor: JsdomClass } }).jsdom.constructor
  const { window: win } = new JSDOM('<!doctype html><body></body>', {
    runScripts: 'dangerously',
    url: 'https://raven.invalid/'
  })
  try {
    const root = win.document.createElement('div')
    root.innerHTML = html
    win.document.body.append(root)
    for (const el of root.querySelectorAll('*')) {
      for (const type of ['click', 'error', 'load', 'mouseover', 'play', 'toggle']) {
        el.dispatchEvent(new win.Event(type, { bubbles: true }))
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
    return win.__ravenPwned
  } finally {
    win.close()
  }
}

describe('fetchFullArticle: rendering', () => {
  it('leaves code text untouched by sanitising', async () => {
    const root = dom(await extract(page('docs')))
    expect(root.querySelectorAll('pre')[2].textContent).toBe(
      'File.foreach(path) do |line|\n  puts line.chomp\nend'
    )
  })
})
