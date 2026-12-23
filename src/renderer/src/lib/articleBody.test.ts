import { describe, expect, it } from 'vitest'
import { renderArticleBody } from './articleBody'
import { sanitizeArticleHtml } from './sanitize'

const labels = { copy: 'Copy code' }
const parse = (html: string): HTMLElement =>
  new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body

describe('renderArticleBody', () => {
  it('reads hints, sanitises, then decorates', () => {
    const html =
      '<div class="highlight-source-python"><pre><code>print(1)</code></pre></div>' +
      '<script>alert(1)</script>'
    const body = parse(renderArticleBody(html, { bionic: false, labels }))
    expect(body.querySelector('script')).toBeNull()
    expect(body.querySelector('.code-block .code-lang')!.textContent).toBe('Python')
    expect(body.querySelector('.code-block pre')!.getAttribute('data-lang')).toBe('python')
    expect(body.querySelector('button[data-copy]')!.getAttribute('aria-label')).toBe('Copy code')
  })

  it('leaves blocks as plain pre elements until the reader finds they scroll', () => {
    const body = parse(renderArticleBody('<pre><code>x</code></pre>', { bionic: true, labels }))
    const pre = body.querySelector('.code-block pre')!
    expect(pre.hasAttribute('tabindex')).toBe(false)
    expect(pre.hasAttribute('role')).toBe(false)
    expect(pre.hasAttribute('aria-label')).toBe(false)
  })

  it('leaves prose without code untouched by decoration', () => {
    const out = renderArticleBody('<p>Hello <code>x</code></p>', { bionic: false, labels })
    expect(out).toBe(sanitizeArticleHtml('<p>Hello <code>x</code></p>'))
    expect(out).not.toContain('code-block')
  })

  it('applies bionic reading to prose', () => {
    const out = renderArticleBody('<p>Reading words</p>', { bionic: true, labels })
    expect(out).toContain('<b class="bionic">')
  })

  it('leaves code blocks exactly as they are under bionic reading', () => {
    const html =
      '<p>Some prose here</p><pre data-lang="javascript"><code>const answer = 42</code></pre>'
    const plain = parse(renderArticleBody(html, { bionic: false, labels }))
    const bionic = parse(renderArticleBody(html, { bionic: true, labels }))
    expect(bionic.querySelector('p b.bionic')).not.toBeNull()
    expect(bionic.querySelector('.code-block')!.outerHTML).toBe(
      plain.querySelector('.code-block')!.outerHTML
    )
    expect(bionic.querySelector('.code-block .bionic')).toBeNull()
    expect(bionic.querySelector('.code-lang')!.textContent).toBe('JavaScript')
  })

  it('keeps two blocks and the prose between them in order under bionic reading', () => {
    const html = '<pre><code>one</code></pre><p>between words</p><pre><code>two</code></pre>'
    const body = parse(renderArticleBody(html, { bionic: true, labels }))
    const kids = Array.from(body.children)
    expect(kids.map((k) => k.tagName + '.' + k.className)).toEqual([
      'DIV.code-block',
      'P.',
      'DIV.code-block'
    ])
    expect(kids[0].querySelector('code')!.textContent).toBe('one')
    expect(kids[2].querySelector('code')!.textContent).toBe('two')
  })

  it('sets a table in its scroller with its alignment, and keeps both under bionic reading', () => {
    const html =
      '<table><tr><th>Item</th><th style="text-align:right">Price</th></tr><tr><td>Bread</td><td align="right">3</td></tr></table>'
    for (const bionic of [false, true]) {
      const body = parse(renderArticleBody(html, { bionic, labels }))
      const table = body.querySelector('.table-scroll.data-table > table')!
      expect(table.querySelectorAll('[data-align="right"]')).toHaveLength(2)
      expect(table.querySelector('[style], [align]')).toBeNull()
    }
  })

  it('returns an empty string for empty input', () => {
    expect(renderArticleBody('', { bionic: true, labels })).toBe('')
  })

  describe('base address', () => {
    const render = (html: string, base?: string): string =>
      renderArticleBody(html, { bionic: false, labels, base })

    it('makes a protocol-relative image https against an https base', () => {
      const out = render('<img src="//cdn.example/a.png">', 'https://site.example/post/1')
      expect(parse(out).querySelector('img')!.getAttribute('src')).toBe('https://cdn.example/a.png')
    })

    it('makes a relative image absolute against the base', () => {
      const out = render('<img src="/a.png"><a href="b">b</a>', 'https://site.example/post/1')
      expect(parse(out).querySelector('img')!.getAttribute('src')).toBe(
        'https://site.example/a.png'
      )
      expect(parse(out).querySelector('a')!.getAttribute('href')).toBe(
        'https://site.example/post/b'
      )
    })

    it('removes a protocol-relative image with no base or a non-web base', () => {
      for (const base of [undefined, '', 'file:///x/feed.xml', 'app://raven/']) {
        const out = render('<img src="//cdn.example/a.png">', base)
        expect(parse(out).querySelector('img')!.hasAttribute('src')).toBe(false)
      }
    })
  })
})
