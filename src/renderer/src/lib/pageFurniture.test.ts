// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { removeFurniture, tidyExtract } from './pageFurniture'

const parse = (body: string): Document =>
  new DOMParser().parseFromString(`<!doctype html><html><body>${body}</body></html>`, 'text/html')

const cleaned = (body: string): HTMLElement => {
  const doc = parse(body)
  removeFurniture(doc, 'https://example.com/news/this-story/')
  return doc.body
}

const tidied = (
  body: string,
  authors: string[] = [],
  facts: Parameters<typeof tidyExtract>[2] = {}
): HTMLElement => {
  const doc = parse(body)
  tidyExtract(doc.body, authors, facts)
  return doc.body
}

const PROSE =
  '<p>A paragraph of ordinary prose that is comfortably long enough to count as the beginning of the story itself.</p>'
const card = (n: number, href = `/news/story-${n}/`): string =>
  `<div><a href="${href}"><img src="/i/${n}.jpg"></a><p>Story number ${n}</p></div>`
const cards = [1, 2, 3, 4].map((n) => card(n)).join('')

describe('removeFurniture', () => {
  it('drops tooltips, dialogs and navigation', () => {
    const body = cleaned(
      `<span role="tooltip">tip</span><dialog>zoom</dialog><nav>topics</nav>${PROSE}`
    )
    expect(body.textContent).not.toMatch(/tip|zoom|topics/)
    expect(body.textContent).toContain('ordinary prose')
  })

  it('drops a disclosure that only held a table of contents, and keeps one with text', () => {
    const body = cleaned(
      `<details><summary>On this page</summary><nav><a href="#a">A</a></nav></details>
       <details><summary>Spoiler</summary><p>It was the gull.</p></details>${PROSE}`
    )
    expect(body.textContent).not.toContain('On this page')
    expect(body.textContent).toContain('It was the gull.')
  })

  it.each([
    [
      'a class on the section',
      `<section class="latest-articles-section"><h2>Nouveau</h2><div>${cards}</div></section>`
    ],
    ['a class in camel case', `<div class="RelatedStories"><div>${cards}</div></div>`],
    ['its heading', `<section><h3>Read next</h3><div>${cards}</div></section>`]
  ])('drops a grid of links to other stories named by %s, with its heading', (_, grid) => {
    const body = cleaned(`<article>${PROSE}</article>${grid}`)
    expect(body.querySelectorAll('img')).toHaveLength(0)
    expect(body.querySelector('h2, h3')).toBeNull()
    expect(body.textContent).toContain('ordinary prose')
  })

  it.each([
    [
      'a photo gallery, whose links open pictures',
      `<div class="latest-gallery">${[1, 2, 3, 4].map((n) => card(n, `/i/${n}-large.jpg`)).join('')}</div>`
    ],
    [
      'a gallery with no links',
      `<h2>Latest photos</h2><div>${'<div><img src="/a.jpg"><p>The bay</p></div>'.repeat(4)}</div>`
    ],
    ['linked cards nothing names as related', `<h2>Where to eat</h2><div>${cards}</div>`],
    [
      'linked cards inside a post its site calls popular',
      `<div class="popular-post">${PROSE}${PROSE}<div>${cards}</div></div>`
    ],
    [
      'a list with real text in each entry',
      `<div class="popular-places">${[1, 2, 3].map((n) => `<div><a href="/p/${n}/"><img src="/i/${n}.jpg"></a>${PROSE}${PROSE}</div>`).join('')}</div>`
    ],
    [
      'a writer’s own list of related links',
      `<h2>Related links</h2><ul><li><a href="/a/">A</a></li><li><a href="/b/">B</a></li><li><a href="/c/">C</a></li></ul>`
    ],
    [
      'cards that link to other sites',
      `<h2>Related projects</h2><div>${[1, 2, 3].map((n) => card(n, `https://site-${n}.example.org/`)).join('')}</div>`
    ]
  ])('keeps %s', (_, html) => {
    const before = parse(`<article>${PROSE}${html}</article>`).body.innerHTML
    expect(cleaned(`<article>${PROSE}${html}</article>`).innerHTML).toBe(before)
  })

  it('takes the grid, never the story around it', () => {
    const body = cleaned(
      `<div>${PROSE}${PROSE}<h2>More from the harbour</h2><div>${cards}</div></div>`
    )
    expect(body.textContent).toContain('ordinary prose')
    expect(body.querySelectorAll('img')).toHaveLength(0)
  })
})

describe('removeFurniture: forms and follow buttons', () => {
  const signup =
    '<div><div><h2>Harbour Weekly</h2><p>Fresh news every day</p></div><form><label>Email (required)</label><input type="email"></form></div>'

  it('drops a newsletter sign-up with its heading', () => {
    const body = cleaned(`<article>${PROSE}${signup}${PROSE}</article>`)
    expect(body.textContent).not.toMatch(/Harbour Weekly|Fresh news|Email/)
    expect(body.querySelectorAll('p')).toHaveLength(2)
  })

  it('drops the sign-up’s small print with it', () => {
    const terms =
      '<div>By providing your information, you agree to our <a href="/terms-of-use">Terms</a> and <a href="/privacy-policy">Privacy Policy</a>.</div>'
    const body = cleaned(
      `${PROSE}<form><h2>Harbour Weekly</h2><input type="email"><div>${terms}</div></form>`
    )
    expect(body.textContent).not.toMatch(/Harbour Weekly|agree/)
    expect(body.textContent).toContain('ordinary prose')
  })

  it('keeps a story inside a form that wraps the whole page', () => {
    const body = cleaned(`<form><article>${PROSE.repeat(8)}</article>${signup}</form>`)
    expect(body.querySelectorAll('article p')).toHaveLength(8)
    expect(body.textContent).not.toContain('Harbour Weekly')
  })

  it('keeps a photo or video that shares a block with a sign-up', () => {
    for (const media of ['<figure><img src="/a.jpg"></figure>', '<iframe src="/v"></iframe>']) {
      const body = cleaned(`<div><div>${media}</div>${signup}</div>${PROSE}`)
      expect(body.querySelector('img, iframe')).not.toBeNull()
      expect(body.textContent).not.toContain('Harbour Weekly')
    }
  })

  it('keeps a short story that shares a block with a sign-up', () => {
    const body = cleaned(`<div>${PROSE}<form><input type="email"></form></div>`)
    expect(body.textContent).toContain('ordinary prose')
  })

  const follow = (name: string): string =>
    `<li><span role="button" aria-haspopup="true">${name}</span></li>`

  it('drops a list of follow buttons with the line that introduces it', () => {
    const body = cleaned(
      `${PROSE}<div><span>Follow topics from this story.</span><ul>${follow('Boats')}${follow('Robin Vale')}</ul></div>`
    )
    expect(body.textContent).not.toMatch(/Follow|Boats|Robin/)
    expect(body.textContent).toContain('ordinary prose')
  })

  it('keeps a word in the story that opens a popup, and a list that is not all buttons', () => {
    const body = cleaned(
      `<p>The <span role="button" aria-haspopup="true">bilge</span> filled.</p><ul>${follow('One')}<li>Two</li></ul>`
    )
    expect(body.textContent).toContain('The bilge filled.')
    expect(body.textContent).toContain('Two')
  })
})

describe('tidyExtract: the author’s card', () => {
  const avatar =
    '<p><a href="/u"><img src="/people/rv.jpg?w=96" width="36" alt="Robin Vale"></a></p>'
  const bio =
    '<div><p>Robin Vale is a senior correspondent who has covered harbours, ferries and the people who run them since 2009.</p></div>'

  it('drops a portrait and the biography beside it', () => {
    const body = tidied(
      `<figure><img src="/a.jpg"></figure><div><div>${avatar}${bio}</div>${PROSE}${PROSE}</div>`,
      ['Robin Vale']
    )
    expect(body.querySelectorAll('img')).toHaveLength(1)
    expect(body.textContent).not.toContain('Robin Vale')
    expect(body.querySelectorAll('p')).toHaveLength(2)
  })

  it('drops only the portrait when the text beside it is the story', () => {
    const body = tidied(`<div>${avatar}${PROSE}</div><p>And then it ended.</p>`, ['Robin Vale'])
    expect(body.querySelector('img')).toBeNull()
    expect(body.querySelectorAll('p')).toHaveLength(2)
  })

  it('knows a portrait by its address when the feed names no author', () => {
    for (const src of ['/uploads/author-photos/9.jpg', '/up%2Fauthors%2F9.jpg']) {
      const body = tidied(`<p><img src="${src}" width="48"></p>${PROSE}`)
      expect(body.querySelector('img')).toBeNull()
    }
  })

  it.each([
    ['a small picture with no sign of an author', '<p><img src="/i/key.png" width="48"></p>'],
    ['a large portrait', '<p><img src="/people/rv.jpg" width="900" alt="Robin Vale"></p>'],
    ['a portrait of no stated size', '<p><img src="/people/rv.jpg" alt="Robin Vale"></p>']
  ])('keeps %s', (_, html) => {
    expect(tidied(html + PROSE, ['Robin Vale']).querySelector('img')).not.toBeNull()
  })

  it('keeps a portrait further into the story', () => {
    const body = tidied(PROSE.repeat(8) + avatar, ['Robin Vale'])
    expect(body.querySelector('img')).not.toBeNull()
  })
})

describe('tidyExtract: the date and the standfirst', () => {
  const published = '2026-12-22T15:19:00Z'
  const deck =
    '<p>Harbour masters say the promises made about the new breakwater were empty ones from the start.</p>'

  it.each([
    '<p><time datetime="2026-12-22T15:19:00Z">Dec 22, 2026, 3:19 PM UTC</time></p>',
    '<p><time>December 22, 2026</time> by <a href="/u">Robin Vale</a></p>',
    '<p><span>Veröffentlicht am</span> <time datetime="2026-12-22">22. Dezember</time></p>'
  ])('drops the article’s own date: %s', (html) => {
    expect(tidied(html + PROSE, ['Robin Vale'], { published }).querySelector('time')).toBeNull()
  })

  it.each([
    '<p><time datetime="2027-03-01">1 March 2027</time></p>',
    '<p>Doors open for the regatta, and the long queue forms, at <time datetime="2026-12-22">noon</time></p>'
  ])('keeps a date that is news: %s', (html) => {
    expect(tidied(html + PROSE, [], { published }).querySelector('time')).not.toBeNull()
  })

  it('shows a standfirst once when the page repeats it, and still drops the byline after it', () => {
    const body = tidied(`<div>${deck}</div><div>${deck}<p>By Robin Vale</p></div>${PROSE}`, [
      'Robin Vale'
    ])
    expect(body.querySelectorAll('p')).toHaveLength(2)
    expect(body.textContent).not.toContain('Robin Vale')
  })

  it('shows a short standfirst once too', () => {
    const short = '<p>The promises made about the breakwater were empty ones.</p>'
    const body = tidied(`<div>${short}</div><div>${short}</div>${PROSE}`)
    expect(body.querySelectorAll('p')).toHaveLength(2)
  })

  it.each([
    ['with the name run on', '<p><span>by</span><span>Robin Vale</span></p>'],
    ['whose name is gone', '<p><span>by<span></span></span></p>']
  ])('drops a byline %s', (_, html) => {
    expect(tidied(html + PROSE, ['Robin Vale']).querySelectorAll('p')).toHaveLength(1)
  })

  it('keeps a line the story itself repeats', () => {
    expect(tidied(PROSE + deck + deck).querySelectorAll('p')).toHaveLength(3)
  })
})

describe('tidyExtract', () => {
  it('drops the byline and relative dates before the story starts, above and below the photo', () => {
    const meta =
      '<div><p><span>Robin Vale</span></p><p><span>Posted</span> <span>4 hours ago</span></p></div>'
    const body = tidied(`<div>${meta}<figure><img src="/a.jpg"></figure>${meta}${PROSE}</div>`, [
      'Robin Vale'
    ])
    expect(body.textContent).not.toMatch(/Robin|ago/)
    expect(body.querySelector('img')).not.toBeNull()
  })

  it.each([
    'By Robin Vale',
    'by robin vale',
    'Posted an hour ago',
    'Updated 23 hours ago',
    '2 days ago'
  ])('recognises “%s”', (line) => {
    expect(tidied(`<p>${line}</p>${PROSE}`, ['Robin Vale']).textContent).not.toContain(line)
  })

  it('keeps the same words once the story has started', () => {
    const body = tidied(`${PROSE}<p>Robin Vale</p><p>4 hours ago</p>`, ['Robin Vale'])
    expect(body.textContent).toContain('Robin Vale')
    expect(body.textContent).toContain('4 hours ago')
  })

  it('keeps an opening line that only mentions the author or a date', () => {
    const body = tidied(`<p>Robin Vale is on holiday.</p><p>It began 4 hours ago.</p>${PROSE}`, [
      'Robin Vale'
    ])
    expect(body.textContent).toContain('on holiday')
    expect(body.textContent).toContain('It began')
  })

  it('drops an opening row of category and tag links', () => {
    const body = tidied(
      `<p><span><a href="https://example.com/category/news/">News</a></span><a href="https://example.com/tag/boats/">Boats</a></p>${PROSE}`
    )
    expect(body.textContent).not.toMatch(/News|Boats/)
  })

  it('keeps an opening link that is the point of the post', () => {
    const body = tidied(
      `<p><a href="https://example.org/paper.html">Read the paper</a></p>${PROSE}`
    )
    expect(body.textContent).toContain('Read the paper')
  })

  it('drops rules and empty blocks left at either end, not those inside', () => {
    const body = tidied(`<div><p></p><hr>${PROSE}<hr>${PROSE}<p> </p><hr></div>`)
    expect(body.querySelectorAll('hr')).toHaveLength(1)
    expect(body.querySelectorAll('p')).toHaveLength(2)
  })

  it('leaves a body with nothing to tidy as it was', () => {
    const html = `<div>${PROSE}<ul><li>One</li></ul><pre>  x</pre></div>`
    expect(tidied(html).innerHTML).toBe(html)
  })
})
