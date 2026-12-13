import { afterEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { ArticleQuery, LibraryBackend } from '@shared/types'
import {
  aiBridge,
  fetchText,
  plainLibrary,
  preferredLanguages,
  saveOpmlFile,
  setLanguage,
  syncBridge
} from './backend'
import { bridge } from './bridge/port'
import { WEB_UPDATE_STATUS } from './bridge/web'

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
    stubApi({ preferredLanguages: async () => ['de-AT', 'en'] })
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
      preferredLanguages: async () => {
        throw new Error('ipc down')
      }
    })
    stubNavigator(['ja'])
    expect(await preferredLanguages()).toEqual(['ja'])
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('sends the resolved language over the bridge', async () => {
    const bridge = vi.fn(async () => {})
    stubApi({ setLanguage: bridge })
    await setLanguage('de')
    expect(bridge).toHaveBeenCalledWith('de')
  })

  it('does nothing without a bridge', async () => {
    await expect(setLanguage('de')).resolves.toBeUndefined()
  })

  it('lets a bridge failure reach the caller', async () => {
    stubApi({
      setLanguage: async () => {
        throw new Error('ipc down')
      }
    })
    await expect(setLanguage('de')).rejects.toThrow('ipc down')
  })
})

describe('fetchText outside the desktop app', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('says fetching needs the desktop app, as a code', async () => {
    ;(window as unknown as { api?: unknown }).api = undefined
    vi.stubEnv('DEV', false)
    expect(await fetchText('https://site.example/feed')).toEqual({
      ok: false,
      status: 0,
      url: 'https://site.example/feed',
      contentType: '',
      body: '',
      error: { code: 'needs-desktop' }
    })
  })
})

describe('fetchText on the dev:web route', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('sends expect=page to the dev route, and only when asked', async () => {
    ;(window as unknown as { api?: unknown }).api = undefined
    vi.stubEnv('DEV', true)
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        calls.push(input)
        return { json: async () => ({ ok: true }) }
      })
    )
    await fetchText('https://site.example/post', { expect: 'page' })
    await fetchText('https://site.example/feed')
    expect(new URL(calls[0], 'http://x').searchParams.get('expect')).toBe('page')
    expect(new URL(calls[1], 'http://x').searchParams.has('expect')).toBe(false)
  })
})

describe('saveOpmlFile outside the desktop app', () => {
  afterEach(() => vi.restoreAllMocks())

  it('downloads under a name without the isolation characters a right-to-left date carries', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    let downloaded = ''
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloaded = this.download
    })
    const name = `Raven ${String.fromCharCode(0x2068)}2026-11-30${String.fromCharCode(0x2069)}.opml`
    const result = await saveOpmlFile('<opml/>', name)
    expect(downloaded).toBe('Raven 2026-11-30.opml')
    expect(result).toEqual({ ok: true, path: 'Raven 2026-11-30.opml' })
  })

  it('leaves an ordinary name as it is', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    expect(await saveOpmlFile('<opml/>', 'subscriptions.opml')).toEqual({
      ok: true,
      path: 'subscriptions.opml'
    })
  })
})

describe('aiBridge', () => {
  afterEach(() => {
    delete (window as unknown as { api?: unknown }).api
  })

  it('is a stub outside the desktop app: off, no keychain, and every action needs the desktop', async () => {
    const ai = aiBridge()
    expect(await ai.status()).toMatchObject({ enabled: false, keychain: 'unavailable' })
    const needs = { ok: false, error: { code: 'needs-desktop' } }
    expect(await ai.saveKey('openai', 'sk-abcdefgh')).toEqual(needs)
    expect(await ai.listModels('openai')).toEqual(needs)
    expect(await ai.test()).toEqual(needs)
    expect(await ai.start({ kind: 'x', args: null })).toEqual(needs)
    expect(await ai.digestLatest({ account: 'local', source: { kind: 'all' } })).toBeNull()
    expect(await ai.summaryFor('f1:a')).toBeNull()
    expect(() => ai.onJob(() => undefined)()).not.toThrow()
  })

  it('hands the real bridge plain data, which structured clone accepts', async () => {
    const seen: unknown[] = []
    const real = {
      setPrefs: async (prefs: unknown) => {
        structuredClone(prefs)
        seen.push(prefs)
      },
      start: async (job: unknown) => {
        structuredClone(job)
        return { ok: true, jobId: 'j1' }
      },
      digestLatest: async (request: unknown) => {
        structuredClone(request)
        seen.push(request)
        return null
      },
      summaryFor: async (id: unknown) => {
        seen.push(id)
        return null
      }
    }
    ;(window as unknown as { api?: unknown }).api = { ai: real }
    const prefs = reactive({ enabled: true, provider: 'gemini', models: { gemini: 'g' } })
    await aiBridge().setPrefs(prefs as never)
    expect(seen[0]).toEqual({ enabled: true, provider: 'gemini', models: { gemini: 'g' } })
    expect(await aiBridge().start(reactive({ kind: 'k', args: { a: 1 } }))).toEqual({
      ok: true,
      jobId: 'j1'
    })
    const request = reactive({ account: 'local', source: reactive({ kind: 'feed', id: 'f' }) })
    expect(await aiBridge().digestLatest(request as never)).toBeNull()
    expect(seen[1]).toEqual({ account: 'local', source: { kind: 'feed', id: 'f' } })
    expect(await aiBridge().summaryFor('f1:a')).toBeNull()
    expect(seen[2]).toBe('f1:a')
  })
})

describe('syncBridge', () => {
  afterEach(() => {
    delete (window as unknown as { api?: unknown }).api
  })

  it('is a stub outside the desktop app: verifying needs the desktop and nothing syncs', async () => {
    const sync = syncBridge()
    expect(await sync.verifyAndSave({ accountId: 'a', service: 'feedbin', secret: 's' })).toEqual({
      ok: false,
      error: { code: 'needs-desktop' }
    })
    expect(await sync.status()).toEqual([])
    expect(await sync.syncNow('a')).toBeUndefined()
    expect(await sync.setAccounts([])).toBeUndefined()
    expect(() => sync.onStatus(() => undefined)()).not.toThrow()
  })

  it('hands the real bridge plain data, which structured clone accepts', async () => {
    const seen: unknown[] = []
    const real = {
      verifyAndSave: async (input: unknown) => {
        structuredClone(input)
        seen.push(input)
        return { ok: true }
      },
      setAccounts: async (accounts: unknown) => {
        structuredClone(accounts)
        seen.push(accounts)
      }
    }
    ;(window as unknown as { api?: unknown }).api = { sync: real }
    const input = reactive({ accountId: 'a', service: 'feedbin', secret: 's' })
    expect(await syncBridge().verifyAndSave(input as never)).toEqual({ ok: true })
    await syncBridge().setAccounts(reactive([reactive({ id: 'a' })]) as never)
    expect(seen).toEqual([{ accountId: 'a', service: 'feedbin', secret: 's' }, [{ id: 'a' }]])
  })
})

describe('the update bridge through the port', () => {
  afterEach(() => {
    delete (window as unknown as { api?: unknown }).api
  })

  it('is a stub outside the desktop app: disabled, and every action does nothing', async () => {
    const update = bridge().update
    expect(await update.status()).toEqual(WEB_UPDATE_STATUS)
    expect(await update.check()).toBeUndefined()
    expect(await update.install()).toBeUndefined()
    expect(await update.setPrefs({ autoCheck: false })).toBeUndefined()
    expect(await update.openReleasePage()).toBeUndefined()
    expect(update.onStatus(() => {})()).toBeUndefined()
  })

  it('hands the real bridge its prefs as plain data (main’s mirror drops any extra field)', async () => {
    const setPrefs = vi.fn(async (prefs: unknown) => void structuredClone(prefs))
    ;(window as unknown as { api: unknown }).api = { update: { setPrefs } }
    const prefs = reactive({ autoCheck: false, extra: 1 })
    await bridge().update.setPrefs(prefs as never)
    expect(setPrefs).toHaveBeenCalledWith({ autoCheck: false, extra: 1 })
  })
})
