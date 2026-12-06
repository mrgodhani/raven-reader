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
})
