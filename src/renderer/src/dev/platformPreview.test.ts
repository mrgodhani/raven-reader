import { afterEach, describe, expect, it, vi } from 'vitest'
import { platform, setPlatformOverride } from '@/lib/backend'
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

  it('draws a 138 x 52 stand-in at the physical top-right, hidden from assistive tech', () => {
    applyPlatformPreview('?platform=win32')
    const el = document.querySelector<HTMLElement>('[data-win-controls]')!
    expect(el.getAttribute('aria-hidden')).toBe('true')
    expect(el.style.position).toBe('fixed')
    expect(el.style.top).toBe('0px')
    expect(el.style.right).toBe('0px')
    expect(el.style.width).toBe('138px')
    expect(el.style.height).toBe('52px')
    expect(el.style.pointerEvents).toBe('none')
    expect(el.children).toHaveLength(3)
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
