import { describe, expect, it } from 'vitest'
import { lazySources, loadLazyPictures, loadsPicture, namesPicture } from './leadImage'

const cover = 'https://img.example/p/lead.jpg?w=1200&h=600'
const base = 'https://www.example.com/post'

const parse = (html: string): HTMLElement =>
  new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body
const names = (html: string, address: string, at: string): boolean =>
  namesPicture(parse(html), address, at)

describe('namesPicture', () => {
  it('finds the same address', () => {
    expect(names(`<img src="${cover}">`, cover, base)).toBe(true)
  })
  it('finds it when the body escapes the query', () => {
    expect(names('<img src="https://img.example/p/lead.jpg?w=1200&amp;h=600">', cover, base)).toBe(
      true
    )
  })
  it('finds it when the body uses a different size query or scheme', () => {
    expect(names('<img src="//img.example/p/lead.jpg?w=640">', cover, base)).toBe(true)
  })
  it('finds a relative address', () => {
    expect(names('<img src="/p/lead.jpg">', 'https://www.example.com/p/lead.jpg', base)).toBe(true)
  })
  it('finds it in a lazy attribute or srcset', () => {
    expect(
      names(
        '<img src="data:image/gif;base64,R0lG" data-src="https://img.example/p/lead.jpg">',
        cover,
        base
      )
    ).toBe(true)
    expect(
      names(
        '<img srcset="https://img.example/w_9,c_fit/p/lead.jpg 2x, https://img.example/s.jpg 1x">',
        cover,
        base
      )
    ).toBe(true)
  })
  it.each([
    ['a WordPress size', 'p/lead-150x150.webp', 'p/lead.webp'],
    ['two sizes of one picture', 'p/lead-150x150.jpg', 'p/lead-1024x683.jpg'],
    ['WordPress’s scaled copy', 'p/lead-150x150.jpg', 'p/lead-scaled.jpg'],
    ['a converted copy', 'p/lead-300x200.jpg.webp', 'p/lead.jpg'],
    ['a size in the path', 'p/w_400,c_limit/lead.jpg', 'p/w_1600,c_limit/lead.jpg'],
    ['a shape and an escaped size', 'p/16:9/w_9,c_limit/lead.gif', 'p/1:1/w_99%2Cc_limit/lead.gif'],
    ['a size folder', 'p/1200x800/lead.jpg', 'p/640x480/lead.jpg'],
    ['Blogger’s sizes', 'p/s1600/lead.jpg', 'p/w400-h300/lead.jpg'],
    ['Cloudflare’s sizes', 'cdn-cgi/image/width=400,q=80/p/lead.jpg', 'p/lead.jpg'],
    ['a copy through an image proxy', '_next/image?url=%2Fp%2Flead.jpg&w=640', 'p/lead.jpg'],
    ['a copy through a CDN', 'fetch/w_400/https%3A%2F%2Fimg.example%2Fp%2Flead.jpg', 'p/lead.jpg']
  ])('finds %s', (_, thumb, full) => {
    expect(
      names(`<img src="https://img.example/${full}">`, `https://img.example/${thumb}`, base)
    ).toBe(true)
  })
  it('keeps apart pictures whose names only look alike', () => {
    const shows = (a: string, b: string): boolean =>
      names(`<img src="https://img.example/${a}">`, `https://img.example/${b}`, base)
    expect(shows('p/lead-2.jpg', 'p/lead.jpg')).toBe(false)
    expect(shows('p/lead.png', 'p/lead.jpg')).toBe(false)
    expect(shows('a/lead-150x150.jpg', 'b/lead.jpg')).toBe(false)
    expect(shows('image.php?id=1&w=300', 'image.php?id=2&w=300')).toBe(false)
    expect(shows('image.php?id=1&w=300', 'image.php?id=1&w=900')).toBe(true)
  })
  it('does not match a different picture or a body without images', () => {
    expect(names('<img src="https://img.example/p/other.jpg">', cover, base)).toBe(false)
    expect(names('<p>text</p>', cover, base)).toBe(false)
  })
})

describe('loadsPicture', () => {
  it('finds a picture by the address it loads: its src or a srcset candidate', () => {
    expect(loadsPicture(parse(`<img src="${cover}">`), cover, base)).toBe(true)
    expect(loadsPicture(parse(`<img srcset="${cover} 2x">`), cover, base)).toBe(true)
  })

  it('does not count an address only a page’s script would load', () => {
    expect(loadsPicture(parse(`<img src="data:," data-src="${cover}">`), cover, base)).toBe(false)
    expect(
      loadsPicture(parse(`<img src="https://img.example/s.jpg" data-src="${cover}">`), cover, base)
    ).toBe(false)
  })
})

describe('lazySources', () => {
  const of = (html: string): string[] => lazySources(parse(html).querySelector('img')!)

  it('lists the late addresses of a picture whose src is empty or a placeholder', () => {
    expect(of('<img data-src="/a.jpg">')).toEqual(['/a.jpg'])
    expect(of('<img src="data:image/gif;base64,R0lG" data-original="/b.jpg">')).toEqual(['/b.jpg'])
  })

  it('is empty when the picture already has an address of its own', () => {
    expect(of('<img src="/s.jpg" data-src="/l.jpg">')).toEqual([])
  })
})

describe('loadLazyPictures', () => {
  const src = (html: string): string | null =>
    parse(loadLazyPictures(html)).querySelector('img')!.getAttribute('src')

  it.each(['data-src', 'data-lazy-src', 'data-original'])('takes the address from %s', (name) => {
    expect(src(`<img src="data:image/gif;base64,R0lG" ${name}="/a.jpg">`)).toBe('/a.jpg')
    expect(src(`<img ${name}="/a.jpg">`)).toBe('/a.jpg')
  })

  it('leaves a tracking pixel unloaded', () => {
    expect(src('<img data-src="https://t.example/p.gif" width="1" height="1">')).toBeNull()
  })

  it('returns a body with nothing to load exactly as written', () => {
    for (const html of ['<P>Text', '<IMG SRC=a.png>', '<img src="/s.jpg" data-src=/l.jpg>']) {
      expect(loadLazyPictures(html)).toBe(html)
    }
  })
})
