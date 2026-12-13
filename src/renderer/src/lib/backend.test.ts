import { afterEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { ArticleQuery, LibraryBackend } from '@shared/types'
import { defaultBackend, plainLibrary, preferredLanguages } from './backend'

describe('plainLibrary', () => {
  it('sends reactive arguments as plain data that can be structured-cloned', async () => {
    const seen: unknown[][] = []
    // What Electron's IPC does to arguments: it throws on a Vue Proxy.
    const call =
      (name: string) =>
      async (...args: unknown[]): Promise<never[]> => {
        structuredClone(args)
        seen.push([name, ...args])
        return []
      }
    const bridge = { page: call('page'), setRead: call('setRead') } as unknown as LibraryBackend
    const source = reactive({ kind: 'feed', id: 'f1' })
    const filter = reactive({ account: 'local', source, unreadOnly: false, query: undefined })
    await plainLibrary(bridge).page({ ...filter, limit: 5 } as unknown as ArticleQuery)
    await plainLibrary(bridge).setRead(reactive(['a', 'b']), true)
    expect(seen[0][1]).toEqual({
      account: 'local',
      source: { kind: 'feed', id: 'f1' },
      unreadOnly: false,
      limit: 5
    })
    expect(seen[1]).toEqual(['setRead', ['a', 'b'], true])
  })

  it('can be returned from a promise, as the store does', async () => {
    const bridge = { get: async () => null } as unknown as LibraryBackend
    const wrapped = await Promise.resolve(plainLibrary(bridge))
    expect(typeof wrapped.get).toBe('function')
  })

  it('returns what the bridge returns', async () => {
    const bridge = { get: async () => ({ id: 'x' }) } as unknown as LibraryBackend
    expect(await plainLibrary(bridge).get('x')).toEqual({ id: 'x' })
  })
})

describe('languages', () => {
  const stubApi = (api: Record<string, unknown> | undefined): void => {
    ;(window as unknown as { api?: unknown }).api = api
  }
  const stubNavigator = (languages: readonly string[] | undefined): void => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages as readonly string[])
  }

  afterEach(() => {
    stubApi(undefined)
    vi.restoreAllMocks()
  })

  it('asks the bridge for the OS languages', async () => {
    stubApi({ language: { preferred: async () => ['de-AT', 'en'] } })
    stubNavigator(['fr'])
    expect(await preferredLanguages()).toEqual(['de-AT', 'en'])
  })

  it('falls back to a copy of navigator.languages without a bridge', async () => {
    stubNavigator(['fr', 'en'])
    const result = await preferredLanguages()
    expect(result).toEqual(['fr', 'en'])
    expect(result).not.toBe(navigator.languages)
  })

  it('returns an empty list without a bridge or navigator.languages', async () => {
    stubNavigator(undefined)
    expect(await preferredLanguages()).toEqual([])
  })

  it('logs and uses navigator.languages when the bridge fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubApi({
      language: {
        preferred: async () => {
          throw new Error('ipc down')
        }
      }
    })
    stubNavigator(['ja'])
    expect(await preferredLanguages()).toEqual(['ja'])
    expect(error).toHaveBeenCalledTimes(1)
  })
})

describe('defaultBackend', () => {
  afterEach(() => {
    localStorage.clear()
    ;(window as unknown as { api?: unknown }).api = undefined
  })

  it('is the bridge’s store under the desktop app', async () => {
    const store = { read: vi.fn(async () => ({ a: 1 })), write: vi.fn(async () => {}) }
    ;(window as unknown as { api?: unknown }).api = { store }
    expect(await defaultBackend().read('settings')).toEqual({ a: 1 })
    expect(store.read).toHaveBeenCalledWith('settings')
  })

  it('keeps documents in localStorage under the raven: prefix outside it', async () => {
    const backend = defaultBackend()
    await backend.write('settings', { a: 1 })
    expect(Object.keys(localStorage).some((k) => k.startsWith('raven:'))).toBe(true)
    expect(await backend.read('settings')).toEqual({ a: 1 })
  })
})
