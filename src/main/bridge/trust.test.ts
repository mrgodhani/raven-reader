// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { IpcLike } from './register'
import { guardIpc, isTrustedSender, senderInfoOf, type SenderInfo } from './trust'

const APP = 'app://raven'
const DEV = 'http://localhost:5173'

function info(over: Partial<SenderInfo> = {}): SenderInfo {
  return { frameUrl: `${APP}/index.html`, topFrame: true, mainWindow: true, ...over }
}

describe('isTrustedSender', () => {
  it('trusts the app page in its top frame in a main window', () => {
    expect(isTrustedSender(info(), APP)).toBe(true)
  })

  it('trusts the dev server origin when that is the app origin', () => {
    expect(isTrustedSender(info({ frameUrl: `${DEV}/` }), DEV)).toBe(true)
    expect(isTrustedSender(info({ frameUrl: `${DEV}/#/settings?x=1` }), DEV)).toBe(true)
  })

  it('refuses a subframe of the app origin', () => {
    expect(isTrustedSender(info({ topFrame: false }), APP)).toBe(false)
  })

  it.each([
    'https://evil.example/',
    'app://raven.evil/index.html',
    'app://evil/index.html',
    'file:///Users/me/index.html',
    'about:blank',
    'not a url',
    ''
  ])('refuses another origin: %s', (frameUrl) => {
    expect(isTrustedSender(info({ frameUrl }), APP)).toBe(false)
  })

  it('refuses the dev origin in a packaged build and the app origin in development', () => {
    expect(isTrustedSender(info({ frameUrl: `${DEV}/` }), APP)).toBe(false)
    expect(isTrustedSender(info(), DEV)).toBe(false)
  })

  it('refuses a gone frame', () => {
    expect(isTrustedSender(info({ frameUrl: null }), APP)).toBe(false)
  })

  it('refuses a sender that is not a main window, such as the refresh worker', () => {
    expect(
      isTrustedSender(info({ frameUrl: `${APP}/refresh-worker.html`, mainWindow: false }), APP)
    ).toBe(false)
  })

  it('refuses when the app origin itself is unusable', () => {
    expect(isTrustedSender(info(), 'nonsense')).toBe(false)
  })
})

describe('senderInfoOf', () => {
  const never = (): boolean => false
  const untrusted: SenderInfo = { frameUrl: null, topFrame: false, mainWindow: false }

  it('reads a top frame of a main window', () => {
    const sender = {}
    const isMain = vi.fn((s: unknown) => s === sender)
    const event = { senderFrame: { url: `${APP}/index.html`, parent: null }, sender }
    expect(senderInfoOf(event, isMain)).toEqual(info())
  })

  it('reads a subframe', () => {
    const event = { senderFrame: { url: `${APP}/x.html`, parent: {} }, sender: {} }
    expect(senderInfoOf(event, () => true)).toEqual(
      info({ frameUrl: `${APP}/x.html`, topFrame: false })
    )
  })

  it.each([undefined, null, 42, 'text', {}, { senderFrame: null }, { senderFrame: undefined }])(
    'gives untrusted info for garbage: %j',
    (event) => {
      expect(senderInfoOf(event, never)).toEqual(untrusted)
    }
  )

  it('treats a frame whose url getter throws as gone', () => {
    const senderFrame = {
      get url(): string {
        throw new Error('Render frame was disposed')
      },
      parent: null
    }
    const result = senderInfoOf({ senderFrame, sender: {} }, () => true)
    expect(result.frameUrl).toBeNull()
    expect(isTrustedSender(result, APP)).toBe(false)
  })

  it('treats a non-string url or an undefined parent as odd', () => {
    expect(senderInfoOf({ senderFrame: { url: 5, parent: null }, sender: {} }, () => true)).toEqual(
      { frameUrl: null, topFrame: true, mainWindow: true }
    )
    const result = senderInfoOf({ senderFrame: { url: `${APP}/`, parent: undefined } }, () => true)
    expect(result.topFrame).toBe(false)
  })

  it('treats a throwing isMainWindow as not a main window', () => {
    const event = { senderFrame: { url: `${APP}/`, parent: null }, sender: {} }
    const result = senderInfoOf(event, () => {
      throw new Error('boom')
    })
    expect(result.mainWindow).toBe(false)
  })
})

describe('guardIpc', () => {
  function fake(): { ipc: IpcLike; calls: Map<string, (e: unknown, ...a: unknown[]) => unknown> } {
    const calls = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    return { ipc: { handle: (channel, listener) => void calls.set(channel, listener) }, calls }
  }

  it('passes the event, arguments and result of a trusted call through', () => {
    const { ipc, calls } = fake()
    const handler = vi.fn((_e: unknown, ...args: unknown[]) => ({ got: args }))
    guardIpc(ipc, () => true).handle('store:get', handler)
    const event = { sender: 1 }
    expect(calls.get('store:get')!(event, 'a', { b: 2 })).toEqual({ got: ['a', { b: 2 }] })
    expect(handler).toHaveBeenCalledWith(event, 'a', { b: 2 })
  })

  it('returns a promise from the handler unchanged', async () => {
    const { ipc, calls } = fake()
    guardIpc(ipc, () => true).handle('c', async () => 7)
    await expect(calls.get('c')!({})).resolves.toBe(7)
  })

  it('lets the handler’s own error through untouched', () => {
    const { ipc, calls } = fake()
    const failure = new Error('Document too large')
    guardIpc(ipc, () => true).handle('c', () => {
      throw failure
    })
    expect(() => calls.get('c')!({})).toThrow(failure)
  })

  it('refuses an untrusted call with a fixed message and never calls the handler', () => {
    const { ipc, calls } = fake()
    const handler = vi.fn()
    const trusted = vi.fn(() => false)
    guardIpc(ipc, trusted).handle('secrets:get', handler)
    const event = { sender: 'evil' }
    let thrown: unknown
    try {
      calls.get('secrets:get')!(event, 'super-secret-argument')
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toBe('Refused: the call did not come from the app')
    expect(handler).not.toHaveBeenCalled()
    expect(trusted).toHaveBeenCalledWith(event)
  })

  it('refuses when the predicate itself throws', () => {
    const { ipc, calls } = fake()
    const handler = vi.fn()
    guardIpc(ipc, () => {
      throw new Error('inspect failed')
    }).handle('c', handler)
    expect(() => calls.get('c')!({}, 'x')).toThrow('Refused: the call did not come from the app')
    expect(handler).not.toHaveBeenCalled()
  })

  it('keeps the channel it was registered on', () => {
    const { ipc, calls } = fake()
    const guarded = guardIpc(ipc, () => true)
    guarded.handle('a:b', () => 1)
    guarded.handle('c:d', () => 2)
    expect([...calls.keys()]).toEqual(['a:b', 'c:d'])
  })
})
