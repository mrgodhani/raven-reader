import { describe, expect, it } from 'vitest'
import { inlineParts, inlinePlainText } from './inline'

describe('inlineParts', () => {
  it('keeps plain text as one part', () => {
    expect(inlineParts('hello world')).toEqual([{ text: 'hello world' }])
  })

  it('splits a bold pair', () => {
    expect(inlineParts('a **b** c')).toEqual([
      { text: 'a ' },
      { text: 'b', bold: true },
      { text: ' c' }
    ])
  })

  it('leaves an unclosed ** as literal text', () => {
    expect(inlineParts('a **b')).toEqual([{ text: 'a **b' }])
  })

  it('returns no parts for an empty line', () => {
    expect(inlineParts('')).toEqual([])
  })

  it('keeps HTML-looking text literal', () => {
    expect(inlineParts('<b>x</b> <script>alert(1)</script>')).toEqual([
      { text: '<b>x</b> <script>alert(1)</script>' }
    ])
  })

  it('handles a very long line', () => {
    const line = '**a** '.repeat(50_000)
    const parts = inlineParts(line)
    expect(parts.length).toBeGreaterThan(0)
    expect(inlinePlainText(parts)).toBe('a '.repeat(50_000))
  })
})

describe('inlinePlainText', () => {
  it('joins the parts without markers', () => {
    expect(inlinePlainText(inlineParts('a **b** c'))).toBe('a b c')
  })

  it('is empty for no parts', () => {
    expect(inlinePlainText([])).toBe('')
  })
})
