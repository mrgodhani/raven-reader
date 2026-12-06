import { describe, expect, it } from 'vitest'
import { boldLength, toBionicHtml } from './bionic'

describe('boldLength', () => {
  it('bolds one letter of very short words', () => {
    expect(boldLength(1)).toBe(1)
    expect(boldLength(2)).toBe(1)
    expect(boldLength(3)).toBe(1)
  })

  it('bolds roughly the first half of longer words', () => {
    expect(boldLength(4)).toBe(2)
    expect(boldLength(6)).toBe(3)
    expect(boldLength(7)).toBe(4)
    expect(boldLength(12)).toBe(6)
  })
})

describe('toBionicHtml', () => {
  it('wraps the fixation part of each word in a bionic <b>', () => {
    expect(toBionicHtml('<p>The reading</p>')).toBe(
      '<p><b class="bionic">T</b>he <b class="bionic">read</b>ing</p>'
    )
  })

  it('keeps markup, attributes and punctuation intact', () => {
    const out = toBionicHtml('<p>Hi, <a href="https://x.dev">world</a>!</p>')
    expect(out).toBe(
      '<p><b class="bionic">H</b>i, <a href="https://x.dev"><b class="bionic">wor</b>ld</a>!</p>'
    )
  })

  it('leaves code and preformatted text untouched', () => {
    const html = '<p>Run <code>npm install</code></p><pre>keep this</pre>'
    const out = toBionicHtml(html)
    expect(out).toContain('<code>npm install</code>')
    expect(out).toContain('<pre>keep this</pre>')
  })

  it('handles accented letters and apostrophes as part of a word', () => {
    expect(toBionicHtml('<p>café don’t</p>')).toBe(
      '<p><b class="bionic">ca</b>fé <b class="bionic">do</b>n’t</p>'
    )
  })

  it('returns an empty string for empty input', () => {
    expect(toBionicHtml('')).toBe('')
  })
})
