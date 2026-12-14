import { afterEach, describe, expect, it, vi } from 'vitest'
import { absoluteBody, looksLikeHtml, textToHtml } from './feedbody'

describe('looksLikeHtml', () => {
  it('sees a known tag, a comment or a character reference', () => {
    expect(looksLikeHtml('<p>Hi</p>')).toBe(true)
    expect(looksLikeHtml('Line<br/>break')).toBe(true)
    expect(looksLikeHtml('Bold <B class="x">move')).toBe(true)
    expect(looksLikeHtml('a <!-- note --> b')).toBe(true)
    expect(looksLikeHtml('Caf&eacute; &#233; &#xE9;')).toBe(true)
  })

  it('does not take a bare <, an unknown tag name or a bare & for HTML', () => {
    expect(looksLikeHtml('3 < 5 and <3')).toBe(false)
    expect(looksLikeHtml('x <y when <zed> is set')).toBe(false)
    expect(looksLikeHtml('Q&A, AT&T')).toBe(false)
    expect(looksLikeHtml('')).toBe(false)
  })
})

describe('textToHtml', () => {
  it('makes paragraphs of blank-line runs and line breaks of single newlines, escaped', () => {
    expect(textToHtml('One\n \n\nTwo a\nb <c> & "d"')).toBe(
      '<p>One</p>\n<p>Two a<br>\nb &lt;c&gt; &amp; &quot;d&quot;</p>'
    )
  })
})

describe('absoluteBody', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('skips the parse when nothing in the body is relative', () => {
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString')
    const html =
      '<p><img src="https://x.example/a.png"> <a href="#top">t</a> <a href="mailto:a@b.c">m</a></p>'
    expect(absoluteBody(html, 'https://t.example/1')).toBe(html)
    expect(absoluteBody('<p>No addresses</p>', 'https://t.example/1')).toBe('<p>No addresses</p>')
    expect(parse).not.toHaveBeenCalled()
  })

  it('leaves the body alone when there is no http(s) base', () => {
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString')
    expect(absoluteBody('<img src="a.png">', '')).toBe('<img src="a.png">')
    expect(absoluteBody('<img src="a.png">', 'file:///tmp/feed.xml')).toBe('<img src="a.png">')
    expect(parse).not.toHaveBeenCalled()
  })

  it('parses once and resolves unquoted, upper-case and spaced attributes', () => {
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString')
    expect(absoluteBody('<IMG SRC=a.png> <a href = " /b ">b</a>', 'https://t.example/x/1')).toBe(
      '<img src="https://t.example/x/a.png"> <a href="https://t.example/b">b</a>'
    )
    expect(parse).toHaveBeenCalledTimes(1)
  })
})
