import { describe, expect, it } from 'vitest'
import { bodyShowsImage } from './leadImage'

const cover = 'https://img.example/p/lead.jpg?w=1200&h=600'
const base = 'https://www.example.com/post'

describe('bodyShowsImage', () => {
  it('finds the same address', () => {
    expect(bodyShowsImage(`<img src="${cover}">`, cover, base)).toBe(true)
  })
  it('finds it when the body escapes the query', () => {
    expect(
      bodyShowsImage('<img src="https://img.example/p/lead.jpg?w=1200&amp;h=600">', cover, base)
    ).toBe(true)
  })
  it('finds it when the body uses a different size query or scheme', () => {
    expect(bodyShowsImage('<img src="//img.example/p/lead.jpg?w=640">', cover, base)).toBe(true)
  })
  it('finds a relative address', () => {
    expect(
      bodyShowsImage('<img src="/p/lead.jpg">', 'https://www.example.com/p/lead.jpg', base)
    ).toBe(true)
  })
  it('finds it in a lazy attribute or srcset', () => {
    expect(
      bodyShowsImage(
        '<img src="data:image/gif;base64,R0lG" data-src="https://img.example/p/lead.jpg">',
        cover,
        base
      )
    ).toBe(true)
    expect(
      bodyShowsImage(
        '<img srcset="https://img.example/p/lead.jpg 2x, https://img.example/s.jpg 1x">',
        cover,
        base
      )
    ).toBe(true)
  })
  it.each([
    ['a WordPress size', 'p/lead-150x150.webp', 'p/lead.webp'],
    ['two sizes of one picture', 'p/lead-150x150.jpg', 'p/lead-1024x683.jpg'],
    ['WordPress’s scaled copy', 'p/lead-150x150.jpg', 'p/lead-scaled.jpg'],
    ['a converted copy', 'p/lead-300x200.jpg.webp', 'p/lead.jpg']
  ])('finds %s', (_, thumb, full) => {
    expect(
      bodyShowsImage(
        `<img src="https://img.example/${full}">`,
        `https://img.example/${thumb}`,
        base
      )
    ).toBe(true)
  })
  it('keeps apart pictures whose names only look alike', () => {
    const shows = (a: string, b: string): boolean =>
      bodyShowsImage(`<img src="https://img.example/${a}">`, `https://img.example/${b}`, base)
    expect(shows('p/lead-2.jpg', 'p/lead.jpg')).toBe(false)
    expect(shows('p/lead.png', 'p/lead.jpg')).toBe(false)
    expect(shows('a/lead-150x150.jpg', 'b/lead.jpg')).toBe(false)
  })
  it('does not match a different picture or a body without images', () => {
    expect(bodyShowsImage('<img src="https://img.example/p/other.jpg">', cover, base)).toBe(false)
    expect(bodyShowsImage('<p>text</p>', cover, base)).toBe(false)
  })
})
