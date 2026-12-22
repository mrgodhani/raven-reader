// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { showPicturesOnce } from './repeatedPictures'

const shown = (html: string): HTMLElement => {
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  showPicturesOnce(body, 'https://example.com/post/')
  return body
}
const sources = (html: string): (string | null)[] =>
  [...shown(html).querySelectorAll('img')].map((img) => img.getAttribute('src'))

const PROSE = `<p>${'A sentence of the story that somebody would want to read. '.repeat(3)}</p>`

describe('showPicturesOnce', () => {
  it('shows the phone and desktop copies of a picture once', () => {
    const body = shown(
      `<div><p><img src="/i/hero.jpg?crop=0,0,100,100&amp;w=2400"></p><p><img src="/i/hero.jpg?w=2400"></p></div>${PROSE}`
    )
    expect(body.querySelectorAll('img')).toHaveLength(1)
    // Nothing is left where the other copy was.
    expect(body.querySelectorAll('p')).toHaveLength(2)
  })

  it('keeps the largest copy, where the first one was', () => {
    expect(
      sources(
        `<a href="/x"><img src="/i/a.jpg?w=300"></a><a href="/x"><img src="/i/a.jpg?w=1200"></a>`
      )
    ).toEqual(['/i/a.jpg?w=1200'])
    expect(
      sources('<p><img src="/i/a-300x200.jpg"></p><p><img src="/i/a-1024x683.jpg"></p>')
    ).toEqual(['/i/a-1024x683.jpg'])
    expect(
      sources('<img src="/i/a.jpg" width="1600"><img src="/i/a.jpg?small" width="400">')
    ).toEqual(['/i/a.jpg'])
  })

  it('keeps the uncropped copy of two that are as wide', () => {
    expect(
      sources(
        '<img src="/i/a.jpg?crop=16.6%2C0%2C66.7%2C100&amp;w=2400"><img src="/i/a.jpg?crop=0%2C0%2C100%2C100&amp;w=2400">'
      )
    ).toEqual(['/i/a.jpg?crop=0%2C0%2C100%2C100&w=2400'])
  })

  it('keeps the caption, whichever copy has it', () => {
    const plain = '<figure><img src="/i/a.jpg?w=900"></figure>'
    const captioned = '<figure><img src="/i/a.jpg?w=300"><figcaption>A hull</figcaption></figure>'
    for (const html of [plain + captioned, captioned + plain]) {
      const body = shown(html)
      expect(body.querySelectorAll('figure')).toHaveLength(1)
      expect(body.querySelector('figure img')?.getAttribute('src')).toBe('/i/a.jpg?w=900')
      expect(body.querySelector('figcaption')?.textContent).toBe('A hull')
    }
  })

  it('replaces a whole picture element, not only its fallback', () => {
    const body = shown(
      '<picture><source srcset="/i/a.jpg?w=200"><img src="/i/a.jpg?w=200"></picture><picture><source srcset="/i/a.jpg?w=900"><img src="/i/a.jpg?w=900"></picture>'
    )
    expect(body.querySelectorAll('picture')).toHaveLength(1)
    expect(body.innerHTML).not.toContain('w=200')
  })

  it.each([
    ['a divider used between sections', `<img src="/i/line.png">${PROSE}<img src="/i/line.png">`],
    [
      'a picture shown in a list and again beside its own entry',
      '<img src="/i/a.jpg"><img src="/i/b.jpg"><img src="/i/a.jpg">'
    ],
    [
      'two views of one picture with captions of their own',
      '<figure><img src="/i/a.jpg?crop=1"><figcaption>The bow</figcaption></figure><figure><img src="/i/a.jpg?crop=2"><figcaption>The stern</figcaption></figure>'
    ],
    ['pictures told apart by the query', '<img src="/image?id=1"><img src="/image?id=2">'],
    ['different pictures', '<img src="/i/a.jpg"><img src="/i/b.jpg">'],
    [
      'a picture and its embedded data',
      '<img src="data:image/gif;base64,R0"><img src="data:image/gif;base64,R0">'
    ]
  ])('leaves %s alone', (_, html) => {
    const before = new DOMParser().parseFromString(html, 'text/html').body.innerHTML
    expect(shown(html).innerHTML).toBe(before)
  })
})
