import { afterEach, describe, expect, it, vi } from 'vitest'
import { platform, setPlatformOverride } from '@/lib/backend'
import { bridge, isDesktop } from '@/lib/bridge/port'
import { CAPTION_BUTTONS_HEIGHT } from '@shared/windowControls'
import { applyPlatformPreview, parsePlatformParam, WIN_CONTROLS } from './platformPreview'

const root = document.documentElement

function reset(): void {
  setPlatformOverride(null)
  delete root.dataset.platform
  for (const name of ['--wco-x', '--wco-width', '--wco-height']) root.style.removeProperty(name)
  document.querySelector('[data-win-controls]')?.remove()
}

afterEach(() => {
  reset()
  vi.unstubAllEnvs()
})

describe('parsePlatformParam', () => {
  it('accepts win32 only', () => {
    expect(parsePlatformParam('?platform=win32')).toBe('win32')
    expect(parsePlatformParam('?platform=darwin')).toBeNull()
    expect(parsePlatformParam('?theme=dark')).toBeNull()
    expect(parsePlatformParam('')).toBeNull()
  })
})

describe('applyPlatformPreview', () => {
  it('makes platform() report win32 and sets data-platform', () => {
    expect(applyPlatformPreview('?platform=win32')).toBe(true)
    expect(platform()).toBe('win32')
    expect(root.dataset.platform).toBe('win32')
  })

  it('defines the overlay variables with Chromium semantics (the area the buttons leave free)', () => {
    applyPlatformPreview('?platform=win32')
    expect(root.style.getPropertyValue('--wco-x')).toBe('0px')
    expect(root.style.getPropertyValue('--wco-width')).toBe(`calc(100vw - ${WIN_CONTROLS.width}px)`)
    expect(root.style.getPropertyValue('--wco-height')).toBe(`${WIN_CONTROLS.height}px`)
  })

  it('draws its stand-in at the height main first gives the buttons', () => {
    expect(WIN_CONTROLS.height).toBe(CAPTION_BUTTONS_HEIGHT)
  })

  it('draws a 138 x 51 stand-in at the physical top-right, hidden from assistive tech', () => {
    applyPlatformPreview('?platform=win32')
    const el = document.querySelector<HTMLElement>('[data-win-controls]')!
    expect(el.getAttribute('aria-hidden')).toBe('true')
    expect(el.style.position).toBe('fixed')
    expect(el.style.top).toBe('0px')
    expect(el.style.right).toBe('0px')
    expect(el.style.width).toBe('138px')
    expect(el.style.height).toBe('51px')
    expect(el.style.pointerEvents).toBe('none')
    expect(el.children).toHaveLength(3)
  })

  it('keeps the buttons in Windows’ order (minimise, maximise, close) in right-to-left too', () => {
    document.documentElement.dir = 'rtl'
    applyPlatformPreview('?platform=win32')
    const el = document.querySelector<HTMLElement>('[data-win-controls]')!
    expect(el.style.direction).toBe('ltr')
    expect([...el.children].map((c) => c.textContent)).toEqual(['\u2014', '\u2610', '\u2715'])
    document.documentElement.removeAttribute('dir')
  })

  it('paints the stand-in with the style Raven sends for the buttons, as Windows would', async () => {
    applyPlatformPreview('?platform=win32')
    expect(isDesktop('window')).toBe(true)
    await bridge().window.setControlsStyle({ color: '#08090a', ink: '#f4f5f6', height: 48 })
    const el = document.querySelector<HTMLElement>('[data-win-controls]')!
    expect(el.style.background).toBe('rgb(8, 9, 10)')
    expect(el.style.color).toBe('rgb(244, 245, 246)')
    expect(el.style.height).toBe('48px')
    // Chromium's titlebar-area-height follows the height given to the overlay.
    expect(root.style.getPropertyValue('--wco-height')).toBe('48px')
  })

  it('draws one stand-in however often it is applied', () => {
    applyPlatformPreview('?platform=win32')
    applyPlatformPreview('?platform=win32')
    expect(document.querySelectorAll('[data-win-controls]')).toHaveLength(1)
  })

  it('does nothing without the parameter', () => {
    expect(applyPlatformPreview('?theme=dark')).toBe(false)
    expect(platform()).toBe('web')
    expect(root.dataset.platform).toBeUndefined()
    expect(root.style.getPropertyValue('--wco-width')).toBe('')
    expect(document.querySelector('[data-win-controls]')).toBeNull()
  })

  it('is ignored outside a development build', () => {
    vi.stubEnv('DEV', false)
    expect(applyPlatformPreview('?platform=win32')).toBe(false)
    expect(platform()).toBe('web')
    expect(root.dataset.platform).toBeUndefined()
    expect(document.querySelector('[data-win-controls]')).toBeNull()
  })
})

describe('setPlatformOverride', () => {
  it('has no effect outside a development build', () => {
    vi.stubEnv('DEV', false)
    setPlatformOverride('win32')
    expect(platform()).toBe('web')
  })
})
