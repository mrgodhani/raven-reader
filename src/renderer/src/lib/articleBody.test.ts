import { describe, expect, it } from 'vitest'
import { displayArticle } from './articleBody'
import { sanitizeArticleHtml } from './sanitize'

const labels = { copy: 'Copy code' }
const parse = (html: string): HTMLElement =>
  new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body

const htmlOf = (...args: Parameters<typeof displayArticle>): string => displayArticle(...args).html

describe('displayArticle', () => {
  it('reads hints, sanitises, then decorates', () => {
    const html =
      '<div class="highlight-source-python"><pre><code>print(1)</code></pre></div>' +
      '<script>alert(1)</script>'
    const body = parse(htmlOf(html, { bionic: false, labels }))
    expect(body.querySelector('script')).toBeNull()
    expect(body.querySelector('.code-block .code-lang')!.textContent).toBe('Python')
    expect(body.querySelector('.code-block pre')!.getAttribute('data-lang')).toBe('python')
    expect(body.querySelector('button[data-copy]')!.getAttribute('aria-label')).toBe('Copy code')
  })

  it('leaves blocks as plain pre elements until the reader finds they scroll', () => {
    const body = parse(htmlOf('<pre><code>x</code></pre>', { bionic: true, labels }))
    const pre = body.querySelector('.code-block pre')!
    expect(pre.hasAttribute('tabindex')).toBe(false)
    expect(pre.hasAttribute('role')).toBe(false)
    expect(pre.hasAttribute('aria-label')).toBe(false)
  })

  it('leaves prose without code untouched by decoration', () => {
    const out = htmlOf('<p>Hello <code>x</code></p>', { bionic: false, labels })
    expect(out).toBe(sanitizeArticleHtml('<p>Hello <code>x</code></p>'))
    expect(out).not.toContain('code-block')
  })

  it('applies bionic reading to prose', () => {
    const out = htmlOf('<p>Reading words</p>', { bionic: true, labels })
    expect(out).toContain('<b class="bionic">')
  })

  it('leaves code blocks exactly as they are under bionic reading', () => {
    const html =
      '<p>Some prose here</p><pre data-lang="javascript"><code>const answer = 42</code></pre>'
    const plain = parse(htmlOf(html, { bionic: false, labels }))
    const bionic = parse(htmlOf(html, { bionic: true, labels }))
    expect(bionic.querySelector('p b.bionic')).not.toBeNull()
    expect(bionic.querySelector('.code-block')!.outerHTML).toBe(
      plain.querySelector('.code-block')!.outerHTML
    )
    expect(bionic.querySelector('.code-block .bionic')).toBeNull()
    expect(bionic.querySelector('.code-lang')!.textContent).toBe('JavaScript')
  })

  it('keeps two blocks and the prose between them in order under bionic reading', () => {
    const html = '<pre><code>one</code></pre><p>between words</p><pre><code>two</code></pre>'
    const body = parse(htmlOf(html, { bionic: true, labels }))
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
      const body = parse(htmlOf(html, { bionic, labels }))
      const table = body.querySelector('.table-scroll.data-table > table')!
      expect(table.querySelectorAll('[data-align="right"]')).toHaveLength(2)
      expect(table.querySelector('[style], [align]')).toBeNull()
    }
  })

  it('returns an empty string for empty input', () => {
    expect(htmlOf('', { bionic: true, labels })).toBe('')
  })

  describe('base address', () => {
    const render = (html: string, base?: string): string =>
      htmlOf(html, { bionic: false, labels, base })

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

  describe('pictures and the cover', () => {
    const cover = 'https://site.example/lead.jpg'
    const base = 'https://site.example/post/1'
    const show = (html: string, thumbnail: string | undefined = cover) =>
      displayArticle(html, { bionic: false, labels, base, cover: thumbnail })
    const srcOf = (html: string): string | null | undefined =>
      parse(html).querySelector('img')?.getAttribute('src')

    it('loads a lazy picture, so the cover is not needed', () => {
      const shown = show('<p>Hi</p><img src="data:image/gif;base64,R0lG" data-src="/lead.jpg">')
      expect(srcOf(shown.html)).toBe(cover)
      expect(shown.cover).toBeUndefined()
    })

    it('shows the cover when the body has no picture, or only a different one', () => {
      expect(show('<p>Hi</p>').cover).toBe(cover)
      expect(show('<img src="/other.jpg">').cover).toBe(cover)
    })

    it('shows the cover when the body names it only where it will never load', () => {
      expect(show('<img src="/small.jpg" data-src="/lead.jpg">').cover).toBe(cover)
    })

    it('shows a late picture once when the page also gives it for browsers without scripts', () => {
      const late = '<img src="data:image/gif;base64,R0lG" data-src="/lead.jpg">'
      const shown = show(`<noscript><img src="${cover}?w=9"></noscript>${late}`)
      expect(parse(shown.html).querySelectorAll('img')).toHaveLength(1)
      expect(srcOf(shown.html)).toBe(cover)
      expect(shown.cover).toBeUndefined()
    })

    it('keeps a no-script picture that is not a copy of a late one', () => {
      const html = '<noscript><img src="/b.jpg"></noscript><img data-src="/a.jpg">'
      expect(parse(show(html).html).querySelectorAll('img')).toHaveLength(2)
      expect(srcOf(show('<noscript><img src="/b.jpg"></noscript>').html)).toBe(
        'https://site.example/b.jpg'
      )
    })

    it('never loads an unsafe lazy address', () => {
      expect(srcOf(show('<img data-src="javascript:alert(1)">').html)).toBeNull()
      expect(
        srcOf(
          displayArticle('<img data-src="//evil.example/x.png">', { bionic: false, labels }).html
        )
      ).toBeNull()
    })

    it('has no cover to show when the article has none, and keeps it for an empty body', () => {
      expect(displayArticle('<p>Hi</p>', { bionic: false, labels, base }).cover).toBeUndefined()
      expect(show('')).toEqual({ html: '', cover })
    })
  })
})
