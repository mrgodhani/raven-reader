// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createWindowHandlers, type WindowDeps } from './windowIpc'

const GOOD = { color: '#08090a', ink: '#f4f5f6', height: 52 }

function setup(overrides: Partial<WindowDeps> = {}) {
  const win = { name: 'window' }
  const base = {
    platform: 'win32' as NodeJS.Platform,
    windowFor: vi.fn((sender: unknown): unknown => (sender === 'gone' ? null : win)),
    setTitleBarOverlay: vi.fn<WindowDeps['setTitleBarOverlay']>(),
    log: vi.fn<WindowDeps['log']>()
  }
  const deps = { ...base, ...overrides } as typeof base
  return { deps, win, create: createWindowHandlers(deps) }
}

describe('setControlsStyle on Windows', () => {
  it('paints the caption buttons of the window that asked', () => {
    const { deps, win, create } = setup()
    create({ sender: 'a' }).setControlsStyle(GOOD)
    expect(deps.windowFor).toHaveBeenCalledWith('a')
    expect(deps.setTitleBarOverlay).toHaveBeenCalledExactlyOnceWith(win, {
      color: '#08090a',
      symbolColor: '#f4f5f6',
      height: 52
    })
    expect(deps.log).not.toHaveBeenCalled()
  })

  it('passes on only the three fields it checked', () => {
    const { deps, win, create } = setup()
    create({ sender: 'a' }).setControlsStyle({ ...GOOD, symbolColor: '#ff0000', extra: 1 })
    expect(deps.setTitleBarOverlay).toHaveBeenCalledExactlyOnceWith(win, {
      color: '#08090a',
      symbolColor: '#f4f5f6',
      height: 52
    })
  })

  it('does nothing when the window that asked is gone', () => {
    const { deps, create } = setup()
    create({ sender: 'gone' }).setControlsStyle(GOOD)
    expect(deps.setTitleBarOverlay).not.toHaveBeenCalled()
    expect(deps.log).not.toHaveBeenCalled()
  })

  it('ignores a refused style and logs only the first refusal, without the value', () => {
    const { deps, create } = setup()
    create({ sender: 'a' }).setControlsStyle({ ...GOOD, color: 'url(javascript:x)' })
    create({ sender: 'b' }).setControlsStyle({ ...GOOD, height: 9000 })
    create({ sender: 'a' }).setControlsStyle('not a style')
    expect(deps.setTitleBarOverlay).not.toHaveBeenCalled()
    expect(deps.log).toHaveBeenCalledOnce()
    expect(JSON.stringify(deps.log.mock.calls)).not.toContain('javascript')
  })

  it('still paints a good style after refusing a bad one', () => {
    const { deps, win, create } = setup()
    const handlers = create({ sender: 'a' })
    handlers.setControlsStyle({ ...GOOD, ink: '#fff' })
    handlers.setControlsStyle(GOOD)
    expect(deps.setTitleBarOverlay).toHaveBeenCalledExactlyOnceWith(win, expect.anything())
  })

  it('logs a window that refuses to be painted, and doesn’t throw back to the renderer', () => {
    const failure = new Error('Object has been destroyed')
    const { deps, create } = setup({
      setTitleBarOverlay: vi.fn(() => {
        throw failure
      })
    })
    expect(() => create({ sender: 'a' }).setControlsStyle(GOOD)).not.toThrow()
    expect(deps.log).toHaveBeenCalledExactlyOnceWith(expect.any(String), failure)
  })
})

describe('setControlsStyle elsewhere', () => {
  it.each(['darwin', 'linux'] as const)('does nothing on %s, even for a bad style', (platform) => {
    const { deps, create } = setup({ platform })
    create({ sender: 'a' }).setControlsStyle(GOOD)
    create({ sender: 'a' }).setControlsStyle({ color: 'nope' })
    expect(deps.windowFor).not.toHaveBeenCalled()
    expect(deps.setTitleBarOverlay).not.toHaveBeenCalled()
    expect(deps.log).not.toHaveBeenCalled()
  })
})

describe('the factory', () => {
  it('reads no window when it is built, only when a call arrives', () => {
    const { deps, create } = setup()
    create({ sender: undefined })
    expect(deps.windowFor).not.toHaveBeenCalled()
  })
})
