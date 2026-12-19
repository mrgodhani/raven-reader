import { describe, expect, it } from 'vitest'
import { largestSrcsetUrl, mapSrcsetUrls, parseSrcset } from './srcset'

const CDN = 'https://res.cloudinary.com/x/image/fetch/f_auto,q_80/w_400/https://files.example/a.png'

describe('parseSrcset', () => {
  it('reads each candidate with its descriptor', () => {
    expect(parseSrcset('a.jpg 1x, b.jpg 2x')).toEqual([
      { url: 'a.jpg', descriptor: '1x' },
      { url: 'b.jpg', descriptor: '2x' }
    ])
  })

  it('keeps a comma inside an address, as a CDN transform puts there', () => {
    expect(parseSrcset(`${CDN} 400w,\n${CDN.replace('w_400', 'w_800')} 800w`)).toEqual([
      { url: CDN, descriptor: '400w' },
      { url: CDN.replace('w_400', 'w_800'), descriptor: '800w' }
    ])
  })

  it('ends an address at a trailing comma, so a candidate may have no descriptor', () => {
    expect(parseSrcset('/one.jpg, /two.jpg 2x')).toEqual([
      { url: '/one.jpg', descriptor: '' },
      { url: '/two.jpg', descriptor: '2x' }
    ])
    expect(parseSrcset('/one.jpg,/two.jpg')).toEqual([{ url: '/one.jpg,/two.jpg', descriptor: '' }])
  })

  it('gives nothing for an empty value', () => {
    expect(parseSrcset('  ')).toEqual([])
  })
})

describe('mapSrcsetUrls', () => {
  it('rewrites every address and leaves the descriptors', () => {
    expect(mapSrcsetUrls('a.jpg 1x, b.jpg 2x', (u) => `https://h.example/${u}`)).toBe(
      'https://h.example/a.jpg 1x, https://h.example/b.jpg 2x'
    )
  })

  it('does not split an address that holds a comma', () => {
    expect(mapSrcsetUrls(`${CDN} 400w`, (u) => u)).toBe(`${CDN} 400w`)
  })
})

describe('largestSrcsetUrl', () => {
  it('takes the widest, or the densest, candidate', () => {
    expect(largestSrcsetUrl('a.jpg 320w, b.jpg 960w')).toBe('b.jpg')
    expect(largestSrcsetUrl('/one.jpg, /two.jpg 2x')).toBe('/two.jpg')
    expect(largestSrcsetUrl('/one.jpg')).toBe('/one.jpg')
    expect(largestSrcsetUrl('')).toBe('')
  })

  it('returns a whole address that holds a comma', () => {
    expect(largestSrcsetUrl(`${CDN} 400w`)).toBe(CDN)
  })
})
