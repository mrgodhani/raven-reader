// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { NARRATION_MAX_CHARS } from './narration'
import { narrationText } from './narrationText'

const FIXTURES = import.meta.glob<string>('./__fixtures__/narration/*.{html,txt}', {
  query: '?raw',
  eager: true,
  import: 'default'
})
function fixture(file: string): string {
  const text = FIXTURES[`./__fixtures__/narration/${file}`]
  if (text === undefined) throw new Error(`missing fixture ${file}`)
  return text
}

const CAP = NARRATION_MAX_CHARS

/** Paragraph HTML whose plain text is exactly `n` characters. */
function para(n: number, ch = 'a'): string {
  return `<p>${ch.repeat(n)}</p>`
}

describe('narrationText', () => {
  it('puts the title, a blank line, then the body', () => {
    const r = narrationText('Hello', '<p>One.</p><p>Two &amp; three.</p>')
    expect(r).toEqual({ text: 'Hello\n\nOne.\n\nTwo & three.', truncated: false })
  })

  it('drops code, tables, images, figures and captions from a real-looking article', () => {
    const r = narrationText('Why feeds', fixture('article.html'))
    expect(r?.truncated).toBe(false)
    expect(r?.text).toBe(
      'Why feeds\n\nWhy feeds endure\n\nFeeds are simple & durable. They nothing you did not ask for.\n\nReaders choose what to read.'
    )
  })

  it.each([
    ['pre', '<pre>code here</pre>'],
    ['inline code', '<code>code here</code>'],
    ['table', '<table><tr><td>code here</td></tr></table>'],
    ['figure', '<figure><img src="x"><figcaption>code here</figcaption></figure>'],
    ['figcaption alone', '<figcaption>code here</figcaption>'],
    ['image', '<img alt="code here" src="x">'],
    ['nested tables', '<table><tr><td><table><tr><td>code here</td></tr></table></td></tr></table>']
  ])('removes %s', (_name, markup) => {
    const r = narrationText('T', `<p>Before.</p>${markup}<p>After.</p>`)
    expect(r?.text).toBe('T\n\nBefore.\n\nAfter.')
  })

  it('keeps words around inline code apart', () => {
    expect(narrationText('', '<p>Run<code>ls</code>now</p>')?.text).toBe('Run now')
  })

  it('omits the blank line when the title is empty', () => {
    expect(narrationText('  ', '<p>Body</p>')?.text).toBe('Body')
  })

  it('returns null for an empty or whitespace-only body', () => {
    expect(narrationText('Title', '')).toBeNull()
    expect(narrationText('Title', '  <p> &nbsp; </p>\n')).toBeNull()
    expect(narrationText('Title', '<pre>only code</pre><img src="x">')).toBeNull()
  })

  describe('truncation', () => {
    it('is not truncated at exactly the cap, title included', () => {
      const title = 'Title'
      const bodyLen = CAP - title.length - 2
      const r = narrationText(title, para(bodyLen))
      expect(r?.text.length).toBe(CAP)
      expect(r?.truncated).toBe(false)
    })

    it('is truncated one over the cap, at the last whole paragraph', () => {
      const title = 'Title'
      const first = para(100, 'a')
      const bodyLen = CAP - title.length - 2 - 100 - 2 + 1
      const r = narrationText(title, first + para(bodyLen, 'b'))
      expect(r?.truncated).toBe(true)
      expect(r?.text).toBe(`Title\n\n${'a'.repeat(100)}`)
    })

    it('keeps several paragraphs that fit and drops the rest', () => {
      const html = Array.from({ length: 40 }, (_v, i) => para(500, String(i % 10))).join('')
      const r = narrationText('T', html)
      expect(r?.truncated).toBe(true)
      expect(r?.text.length).toBeLessThanOrEqual(CAP)
      const paragraphs = r?.text.split('\n\n') ?? []
      expect(paragraphs.slice(1).every((p) => p.length === 500)).toBe(true)
      expect(r!.text.length + 502).toBeGreaterThan(CAP)
    })

    it('cuts one giant paragraph at the last sentence end', () => {
      const sentence = 'This is a sentence of modest length. '
      const html = `<p>${sentence.repeat(Math.ceil(CAP / sentence.length) + 5)}</p>`
      const r = narrationText('Giant', html)
      expect(r?.truncated).toBe(true)
      expect(r!.text.length).toBeLessThanOrEqual(CAP)
      expect(r!.text.endsWith('modest length.')).toBe(true)
      expect(r!.text.startsWith('Giant\n\nThis is')).toBe(true)
    })

    it('cuts at the last word when a giant paragraph has no sentence end', () => {
      const r = narrationText('', `<p>${'word '.repeat(CAP)}</p>`)
      expect(r?.truncated).toBe(true)
      expect(r!.text.length).toBeLessThanOrEqual(CAP)
      expect(r!.text.endsWith('word')).toBe(true)
    })

    it('hard-cuts text with no sentence end and no spaces, without splitting a surrogate pair', () => {
      const r = narrationText('', `<p>${'😀'.repeat(CAP)}</p>`)
      expect(r?.truncated).toBe(true)
      expect(r!.text.length).toBeLessThanOrEqual(CAP)
      expect(r!.text.length % 2).toBe(0)
    })

    it('cuts Japanese text with no spaces at 。', () => {
      const unit = fixture('japanese.txt').trim()
      const html = `<p>${unit.repeat(Math.ceil(CAP / unit.length) + 2)}</p>`
      const r = narrationText('日記', html)
      expect(r?.truncated).toBe(true)
      expect(r!.text.length).toBeLessThanOrEqual(CAP)
      expect(r!.text.endsWith('。')).toBe(true)
    })

    it('leaves short Japanese and right-to-left text whole', () => {
      expect(narrationText('日記', `<p>${fixture('japanese.txt').trim()}</p>`)?.truncated).toBe(
        false
      )
      const arabic = narrationText('مرحبا', '<p dir="rtl">هذا نص عربي. وهذه جملة ثانية.</p>')
      expect(arabic).toEqual({ text: 'مرحبا\n\nهذا نص عربي. وهذه جملة ثانية.', truncated: false })
    })

    it('cuts a title over the cap too', () => {
      const r = narrationText('word '.repeat(CAP), '<p>Body.</p>')
      expect(r?.truncated).toBe(true)
      expect(r!.text.length).toBeLessThanOrEqual(CAP)
    })
  })

  describe('hostile input', () => {
    it.each([
      ['unterminated tag', '<p>Hello <b'],
      ['unterminated pre', '<p>Hello</p><pre>never closed <p>x'],
      ['unterminated table', '<p>Hello</p><table><tr><td>x'],
      ['unterminated attribute', '<p>Hello</p><img src="x'],
      ['stray closing tags', '</pre></table></figure><p>Hello</p>'],
      ['nested figures', '<p>Hello</p>' + '<figure>'.repeat(1000) + '</figure>'.repeat(1000)],
      ['lone angle brackets', '<<<>>> < p > Hello']
    ])('does not throw on %s', (_name, html) => {
      let r: ReturnType<typeof narrationText> = null
      expect(() => (r = narrationText('T', html))).not.toThrow()
      if (r !== null) expect((r as { text: string }).text).not.toMatch(/<(?:pre|table|figure|img)/i)
    })

    it('keeps the text before an unterminated pre', () => {
      expect(narrationText('', '<p>Hello</p><pre>never closed')?.text).toBe('Hello')
    })

    it('handles huge input in reasonable time', () => {
      const html = '<p>x</p><pre>y</pre><code>z'.repeat(50_000)
      const start = Date.now()
      const r = narrationText('T', html)
      expect(Date.now() - start).toBeLessThan(3_000)
      expect(r?.text.length).toBeLessThanOrEqual(CAP)
    })

    it('survives non-string input', () => {
      expect(narrationText(undefined as unknown as string, null as unknown as string)).toBeNull()
    })

    it('leaves no markup behind', () => {
      const r = narrationText(
        'T',
        '<div><p>A <b>bold</b> &lt;b&gt; <script>x()</script>word</p></div>'
      )
      expect(r?.text).toBe('T\n\nA bold <b> word')
    })

    describe('a title near the cap', () => {
      const body = '<p>Hello there. More.</p>'
      it.each([CAP - 3, CAP - 2, CAP - 1, CAP, CAP + 1, CAP + 50])(
        'never exceeds the cap with a title of %i characters',
        (n) => {
          const r = narrationText('T'.repeat(n), body)
          expect(r).not.toBeNull()
          expect(r!.text.length).toBeLessThanOrEqual(CAP)
          expect(r!.truncated).toBe(true)
          expect(r!.text.startsWith('T')).toBe(true)
        }
      )

      it('returns the title alone when no room is left for the body', () => {
        expect(narrationText('T'.repeat(CAP - 1), body)).toStrictEqual({
          text: 'T'.repeat(CAP - 1),
          truncated: true
        })
      })

      it('holds the cap for many title and body lengths around it', () => {
        for (let t = CAP - 40; t <= CAP + 40; t += 3) {
          for (const b of [1, 5, 30, 2_000, CAP - 100, CAP, CAP + 100]) {
            const html = `<p>${'word. '.repeat(Math.ceil(b / 6)).slice(0, b)}</p>`
            const r = narrationText('Ab '.repeat(Math.ceil(t / 3)).slice(0, t), html)
            if (r !== null) expect(r.text.length).toBeLessThanOrEqual(CAP)
          }
        }
      })
    })
  })
})
