import { describe, expect, it } from 'vitest'
import { sanitizeArticleHtml } from './sanitize'

describe('sanitizeArticleHtml', () => {
  it('keeps ordinary article markup', () => {
    const html =
      '<h2>Title</h2><p>Body with <em>emphasis</em> and <a href="https://x.dev">a link</a>.</p>'
    expect(sanitizeArticleHtml(html)).toContain('<em>emphasis</em>')
    expect(sanitizeArticleHtml(html)).toContain('href="https://x.dev"')
  })

  it('strips scripts, event handlers and javascript: urls', () => {
    const out = sanitizeArticleHtml(
      '<p onclick="steal()">Hi</p><script>alert(1)</script><a href="javascript:alert(1)">x</a>'
    )
    expect(out).not.toContain('<script')
    expect(out).not.toContain('onclick')
    expect(out).not.toContain('javascript:')
  })

  it('keeps a picture’s own size, so a thumbnail isn’t enlarged, and no other size', () => {
    const out = sanitizeArticleHtml(
      '<img src="https://x.dev/a.jpg" width="150" height="100"><img src="https://x.dev/b.jpg" width="100%">' +
        '<table width="900"><tr><td width="450">x</td></tr></table>'
    )
    expect(out).toContain('width="150"')
    expect(out).toContain('height="100"')
    expect(out).not.toContain('100%')
    expect(out).not.toContain('900')
    expect(out).not.toContain('450')
  })

  it('drops a table’s own colours, borders and floats, which would fight the theme', () => {
    const out = sanitizeArticleHtml(
      '<table align="right" bgcolor="#fff" border="1" cellpadding="4"><tr bgcolor="#eee">' +
        '<th scope="row">h</th><td nowrap background="https://x.dev/bg.png" colspan="2" rowspan="3">x</td></tr></table>'
    )
    expect(out).not.toMatch(/align=|bgcolor|border|cellpadding|nowrap|background/)
    expect(out).toContain('colspan="2"')
    expect(out).toContain('rowspan="3"')
    expect(out).toContain('scope="row"')
  })

  it('keeps data-align only on a cell, and only in the hint’s shape', () => {
    const out = sanitizeArticleHtml(
      '<p data-align="right">p</p><table><tr><td data-align="right">1</td><td data-align="x">2</td></tr></table>'
    )
    expect(out.match(/data-align/g)).toHaveLength(1)
    expect(out).toContain('data-align="right"')
  })

  it('removes iframes, forms and inline styles', () => {
    const out = sanitizeArticleHtml(
      '<iframe src="https://evil.example"></iframe><form><input></form><p style="color:red">t</p>'
    )
    expect(out).not.toContain('<iframe')
    expect(out).not.toContain('<form')
    expect(out).not.toContain('style=')
  })

  it('keeps images with http(s) or local sources', () => {
    expect(sanitizeArticleHtml('<img src="https://x.dev/a.jpg" alt="A">')).toContain(
      'src="https://x.dev/a.jpg"'
    )
  })

  describe('data-lang', () => {
    it('keeps a well-shaped data-lang on pre', () => {
      expect(sanitizeArticleHtml('<pre data-lang="typescript"><code>x</code></pre>')).toContain(
        'data-lang="typescript"'
      )
      expect(sanitizeArticleHtml('<pre data-lang="c++">x</pre>')).toContain('data-lang="c++"')
    })

    it.each(['Type Script', '"><img src=x>', '', 'a'.repeat(33), 'UPPER', 'a/b'])(
      'drops a malformed value %j',
      (v) => {
        const out = sanitizeArticleHtml(`<pre data-lang='${v}'>x</pre>`)
        expect(out).not.toContain('data-lang')
        expect(out).toContain('<pre')
      }
    )

    it('drops data-lang anywhere but pre', () => {
      const out = sanitizeArticleHtml(
        '<p data-lang="js">a</p><code data-lang="js">b</code><div data-lang="js">c</div>'
      )
      expect(out).not.toContain('data-lang')
    })
  })

  describe('protocol-relative addresses', () => {
    const refused = [
      '//evil.example/x.png',
      '/\\evil.example/x.png',
      '\\\\evil.example\\share\\x.png',
      '/\\/evil.example/x.png',
      '//\\evil.example/x.png'
    ]

    it.each(refused)('removes an img src of %s', (src) => {
      const out = sanitizeArticleHtml(`<img src="${src}" alt="a">`)
      expect(out).not.toContain('src=')
    })

    it.each(refused)('removes an a href of %s', (href) => {
      const out = sanitizeArticleHtml(`<a href="${href}">x</a>`)
      expect(out).not.toContain('href=')
    })

    it('removes a srcset that holds a protocol-relative address', () => {
      const out = sanitizeArticleHtml(
        '<img srcset="//evil.example/a.png 1x, /\\evil.example/b.png 2x">'
      )
      expect(out).not.toContain('evil.example')
    })

    it('checks every srcset candidate, not just the first', () => {
      const out = sanitizeArticleHtml(
        '<img srcset="/ok.png 1x, //evil.example/b.png 2x, https://x.dev/c.png 3x, file://host/d.png 4x">'
      )
      expect(out).not.toContain('evil.example')
      expect(out).not.toContain('file:')
      expect(out).toContain('/ok.png 1x')
      expect(out).toContain('https://x.dev/c.png 3x')
    })

    it('keeps single-slash, dot-slash and web addresses', () => {
      const out = sanitizeArticleHtml(
        '<img src="/path/a.png"><img src="./a.png"><img src="https://x.dev/a.png"><a href="/p/b">b</a>'
      )
      expect(out).toContain('src="/path/a.png"')
      expect(out).toContain('src="./a.png"')
      expect(out).toContain('src="https://x.dev/a.png"')
      expect(out).toContain('href="/p/b"')
    })
  })
})
