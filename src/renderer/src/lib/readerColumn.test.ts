import { describe, expect, it } from 'vitest'
import { FIXED_COLUMN, readerColumnStyle } from './readerColumn'

describe('readerColumnStyle', () => {
  it('caps a fixed column', () => {
    expect(readerColumnStyle({ fontSize: 18, width: 'fixed' })).toEqual({
      fontSize: '18px',
      maxWidth: FIXED_COLUMN
    })
  })
  it('leaves a fluid column uncapped', () => {
    const style = readerColumnStyle({ fontSize: 18, width: 'fluid' })
    expect(style).toEqual({ fontSize: '18px' })
    expect('maxWidth' in style).toBe(false)
  })
  it('follows the font size', () => {
    expect(readerColumnStyle({ fontSize: 22, width: 'fixed' }).fontSize).toBe('22px')
  })
})
