// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { CAPTION_BUTTONS_HEIGHT } from './windowControls'

describe('CAPTION_BUTTONS_HEIGHT', () => {
  it('is the reader toolbar’s 52 px less its 1 px bottom border, so the hairline runs under them', () => {
    expect(CAPTION_BUTTONS_HEIGHT).toBe(51)
  })
})
