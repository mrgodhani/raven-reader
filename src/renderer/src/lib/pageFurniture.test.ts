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

const tidied = (body: string, authors: string[] = []): HTMLElement => {
  const doc = parse(body)
  tidyExtract(doc.body, authors)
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
