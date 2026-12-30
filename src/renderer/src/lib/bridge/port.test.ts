import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { isProxy, reactive } from 'vue'
import { ai, BRIDGE, proxy, refresh, sync, update } from '@shared/bridge/capabilities'
import type { ApiOf, Capability } from '@shared/bridge/declare'
import type { ProxyPrefs, RefreshPrefs } from '@shared/types'
import type { UpdateStatus } from '@shared/update'
import { activeOverrides, bridge, isDesktop, setBridge } from './port'
import { NEEDS_DESKTOP, WEB, WEB_UPDATE_STATUS, type WebFallbacks } from './web'

type Name = keyof typeof BRIDGE
type Recorder = ReturnType<typeof vi.fn>

/** A fake capability built from its declaration: every call records its arguments. */
function fakeOf<C extends Capability>(cap: C, reply: unknown = undefined) {
  const calls: Record<string, Recorder> = {}
  const removers: Record<string, () => void> = {}
  for (const [member, decl] of Object.entries(cap.members)) {
    if (decl.kind === 'call') {
      calls[member] = vi.fn(async () => reply)
    } else {
      const remove = (): void => undefined
      removers[member] = remove
      calls[member] = vi.fn(() => remove)
    }
  }
  return { api: calls as unknown as ApiOf<C>, calls, removers }
}

function installApi(api: Partial<Record<Name, unknown>>): void {
  ;(window as unknown as { api?: unknown }).api = api
}

function received(fn: Recorder): unknown[] {
  return fn.mock.calls[0] as unknown[]
}

const restores: (() => void)[] = []
function override(partial: Parameters<typeof setBridge>[0]): () => void {
  const restore = setBridge(partial)
  restores.push(restore)
  return restore
}

afterEach(() => {
  while (restores.length) restores.pop()?.()
  delete (window as unknown as { api?: unknown }).api
  expect(activeOverrides()).toEqual([])
})

describe('bridge(): where each capability comes from', () => {
  it('uses the web fallback when there is no window.api and no override', async () => {
    expect(await bridge().update.status()).toEqual(WEB_UPDATE_STATUS)
  })

  it('reads window.api at call time, so an api set after import is seen', async () => {
    const real = fakeOf(update, 'real')
    installApi({ update: real.api })
    await bridge().update.check()
    expect(real.calls.check).toHaveBeenCalledOnce()
  })

  it('prefers an override to the real capability', async () => {
    const real = fakeOf(update)
    const fake = fakeOf(update)
    installApi({ update: real.api })
    override({ update: fake.api })
    await bridge().update.install()
    expect(fake.calls.install).toHaveBeenCalledOnce()
    expect(real.calls.install).not.toHaveBeenCalled()
  })

  it('swaps only the capability it is given', async () => {
    const realUpdate = fakeOf(update)
    const realProxy = fakeOf(proxy)
    const fakeProxy = fakeOf(proxy)
    installApi({ update: realUpdate.api, proxy: realProxy.api })
    override({ proxy: fakeProxy.api })
    await bridge().update.check()
    await bridge().proxy?.setPrefs({} as ProxyPrefs)
    expect(realUpdate.calls.check).toHaveBeenCalledOnce()
    expect(fakeProxy.calls.setPrefs).toHaveBeenCalledOnce()
    expect(realProxy.calls.setPrefs).not.toHaveBeenCalled()
  })

  it('has every declared capability, and nothing else', () => {
    expect(Object.keys(bridge()).sort()).toEqual(Object.keys(BRIDGE).sort())
  })
})

describe('bridge(): plain data', () => {
  const PREFS = {
    update: { autoCheck: true },
    refresh: { mode: 'cron', intervalMinutes: 30, cron: '0 * * * *', keepRunning: false },
    proxy: {
      mode: 'manual',
      protocol: 'socks5',
      host: 'proxy.example',
      port: 1080,
      username: 'reader',
      hasPassword: true,
      bypass: '*.local, 10.0.0.0/8'
    }
  } satisfies { update: { autoCheck: boolean }; refresh: RefreshPrefs; proxy: ProxyPrefs }

  it.each(Object.keys(BRIDGE) as Name[])(
    'every %s call gets a reactive argument as plain, equal data',
    async (name) => {
      const cap = BRIDGE[name] as Capability
      const real = fakeOf(cap)
      installApi({ [name]: real.api })
      const port = bridge()[name] as unknown as Record<string, (...a: unknown[]) => unknown>
      const sample = reactive({ nested: { list: [1, 'two', null] }, at: '2026-12-13T10:00:00Z' })
      for (const [member, decl] of Object.entries(cap.members)) {
        if (decl.kind !== 'call') continue
        await port[member](sample, undefined)
        const [arg, missing] = received(real.calls[member])
        expect(isProxy(arg), member).toBe(false)
        expect(() => structuredClone(arg), member).not.toThrow()
        expect(arg, member).toEqual({ nested: { list: [1, 'two', null] }, at: sample.at })
        expect(missing, member).toBeUndefined()
      }
    }
  )

  it('clones each setPrefs sample to an equal, cloneable copy', async () => {
    const reals = { update: fakeOf(update), refresh: fakeOf(refresh), proxy: fakeOf(proxy) }
    installApi({ update: reals.update.api, refresh: reals.refresh.api, proxy: reals.proxy.api })
    await bridge().update.setPrefs(reactive({ ...PREFS.update }))
    await bridge().refresh?.setPrefs(reactive({ ...PREFS.refresh }))
    await bridge().proxy?.setPrefs(reactive({ ...PREFS.proxy }))
    for (const name of ['update', 'refresh', 'proxy'] as const) {
      const [arg] = received(reals[name].calls.setPrefs)
      expect(isProxy(arg)).toBe(false)
      expect(structuredClone(arg)).toEqual(PREFS[name])
    }
  })

  it('sends Pinia state as plain data', async () => {
    setActivePinia(createPinia())
    const useSettings = defineStore('portTest', { state: () => ({ proxy: { ...PREFS.proxy } }) })
    const settings = useSettings()
    const real = fakeOf(proxy)
    installApi({ proxy: real.api })
    expect(isProxy(settings.proxy)).toBe(true)
    await bridge().proxy?.setPrefs(settings.proxy)
    const [arg] = received(real.calls.setPrefs)
    expect(isProxy(arg)).toBe(false)
    expect(structuredClone(arg)).toEqual(PREFS.proxy)
  })

  it('keeps undefined arguments undefined', async () => {
    const real = fakeOf(update)
    installApi({ update: real.api })
    const port = bridge().update as unknown as Record<string, (...a: unknown[]) => unknown>
    await port.check(undefined, 1)
    expect(received(real.calls.check)).toEqual([undefined, 1])
    expect(received(real.calls.check)).toHaveLength(2)
  })

  it('passes an event listener through untouched and returns the real remover', () => {
    const real = fakeOf(update)
    installApi({ update: real.api })
    const listener = (status: UpdateStatus): void => void status
    const remove = bridge().update.onStatus(listener)
    expect(received(real.calls.onStatus)[0]).toBe(listener)
    expect(remove).toBe(real.removers.onStatus)
  })

  it('clones arguments on the way to an override too, so a fake sees what main would', async () => {
    const fake = fakeOf(update)
    override({ update: fake.api })
    const prefs = reactive({ autoCheck: false })
    await bridge().update.setPrefs(prefs)
    const [arg] = received(fake.calls.setPrefs)
    expect(arg).not.toBe(prefs)
    expect(isProxy(arg)).toBe(false)
    expect(arg).toEqual({ autoCheck: false })
  })

  it('passes a listener to an override untouched and returns its remover', () => {
    const fake = fakeOf(refresh)
    override({ refresh: fake.api })
    const listener = vi.fn()
    expect(bridge().refresh?.onStatus(listener)).toBe(fake.removers.onStatus)
    expect(received(fake.calls.onStatus)[0]).toBe(listener)
  })
})

// Moved from lib/backend.test.ts (aiBridge on the real bridge), with the same expected values.
describe('bridge().ai on the real bridge', () => {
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
    installApi({ ai: real })
    const prefs = reactive({ enabled: true, provider: 'gemini', models: { gemini: 'g' } })
    await bridge().ai.setPrefs(prefs as never)
    expect(seen[0]).toEqual({ enabled: true, provider: 'gemini', models: { gemini: 'g' } })
    expect(await bridge().ai.start(reactive({ kind: 'k', args: { a: 1 } }))).toEqual({
      ok: true,
      jobId: 'j1'
    })
    const request = reactive({ account: 'local', source: reactive({ kind: 'feed', id: 'f' }) })
    expect(await bridge().ai.digestLatest(request as never)).toBeNull()
    expect(seen[1]).toEqual({ account: 'local', source: { kind: 'feed', id: 'f' } })
    expect(await bridge().ai.summaryFor('f1:a')).toBeNull()
    expect(seen[2]).toBe('f1:a')
  })

  it('passes the real bridge’s other arguments and replies through unchanged', async () => {
    const real = {
      saveKey: vi.fn(async () => ({ ok: true, models: [] })),
      listModels: vi.fn(async () => ({ ok: false, error: { code: 'ai-auth' } })),
      cancel: vi.fn(async () => undefined),
      summaryFor: vi.fn(async () => null)
    }
    installApi({ ai: real })
    expect(await bridge().ai.saveKey('openai', 'k')).toEqual({ ok: true, models: [] })
    expect(real.saveKey).toHaveBeenCalledWith('openai', 'k')
    expect(await bridge().ai.listModels('gemini')).toEqual({
      ok: false,
      error: { code: 'ai-auth' }
    })
    await bridge().ai.cancel('j1')
    expect(real.cancel).toHaveBeenCalledWith('j1')
  })

  it('gives the caller the real bridge’s event remover', () => {
    const removeJob = vi.fn()
    installApi({ ai: { onJob: vi.fn(() => removeJob) } })
    bridge().ai.onJob(() => undefined)()
    expect(removeJob).toHaveBeenCalledTimes(1)
  })

  it('is desktop once the preload exposes it', () => {
    installApi({ ai: fakeOf(ai).api })
    expect(isDesktop('ai')).toBe(true)
  })
})

// Moved from lib/backend.test.ts (syncBridge on the real bridge), with the same expected values.
describe('bridge().sync on the real bridge', () => {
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
    installApi({ sync: real })
    const input = reactive({ accountId: 'a', service: 'feedbin', secret: 's' })
    expect(await bridge().sync.verifyAndSave(input as never)).toEqual({ ok: true })
    await bridge().sync.setAccounts(reactive([reactive({ id: 'a' })]) as never)
    expect(seen).toEqual([{ accountId: 'a', service: 'feedbin', secret: 's' }, [{ id: 'a' }]])
  })

  it('passes the real bridge’s other arguments and replies through unchanged', async () => {
    const real = { syncNow: vi.fn(async () => undefined), status: vi.fn(async () => []) }
    installApi({ sync: real })
    await bridge().sync.syncNow('acct')
    expect(real.syncNow).toHaveBeenCalledWith('acct')
  })

  it('gives the caller the real bridge’s event remover', () => {
    const removeStatus = vi.fn()
    installApi({ sync: { onStatus: vi.fn(() => removeStatus) } })
    bridge().sync.onStatus(() => undefined)()
    expect(removeStatus).toHaveBeenCalledTimes(1)
  })

  it('is desktop once the preload exposes it', () => {
    installApi({ sync: fakeOf(sync).api })
    expect(isDesktop('sync')).toBe(true)
  })
})

describe('bridge(): errors', () => {
  it('lets a rejection reach the caller unchanged, and logs nothing', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined)
    )
    const failure = new Error('main said no')
    const real = fakeOf(update)
    real.calls.check.mockRejectedValueOnce(failure)
    installApi({ update: real.api })
    await expect(bridge().update.check()).rejects.toBe(failure)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })

  it('rejects, rather than throws, when an argument can’t be sent as data', async () => {
    const real = fakeOf(proxy)
    installApi({ proxy: real.api })
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    let returned: Promise<void> | undefined
    expect(() => {
      returned = bridge().proxy!.setPrefs(cyclic as never)
    }).not.toThrow()
    await expect(returned).rejects.toThrow(TypeError)
    expect(real.calls.setPrefs).not.toHaveBeenCalled()
  })
})

describe('isDesktop', () => {
  it('is false with no api, true with the real one or an override, false after restore', () => {
    expect(isDesktop('proxy')).toBe(false)
    installApi({ proxy: fakeOf(proxy).api })
    expect(isDesktop('proxy')).toBe(true)
    expect(isDesktop('refresh')).toBe(false)
    delete (window as unknown as { api?: unknown }).api
    const restore = override({ refresh: fakeOf(refresh).api })
    expect(isDesktop('refresh')).toBe(true)
    restore()
    expect(isDesktop('refresh')).toBe(false)
  })
})

describe('setBridge', () => {
  it('restores nested overrides in LIFO order', async () => {
    const first = fakeOf(update)
    const second = fakeOf(update)
    const outer = setBridge({ update: first.api })
    const inner = setBridge({ update: second.api, proxy: fakeOf(proxy).api })
    expect(activeOverrides().sort()).toEqual(['proxy', 'update'])
    await bridge().update.check()
    expect(second.calls.check).toHaveBeenCalledOnce()

    inner()
    expect(activeOverrides()).toEqual(['update'])
    await bridge().update.check()
    expect(first.calls.check).toHaveBeenCalledOnce()

    outer()
    expect(activeOverrides()).toEqual([])
    expect(await bridge().update.status()).toEqual(WEB_UPDATE_STATUS)
  })

  it('makes a second restore a no-op', () => {
    const outer = setBridge({ update: fakeOf(update).api })
    const inner = setBridge({ update: fakeOf(update).api })
    inner()
    inner()
    expect(activeOverrides()).toEqual(['update'])
    outer()
    expect(activeOverrides()).toEqual([])
  })
})

describe('web fallbacks', () => {
  it('answers update exactly as the old stub did', async () => {
    const web = bridge().update
    expect(await web.status()).toEqual({
      phase: 'disabled',
      reason: 'web',
      current: '',
      mode: 'none',
      kind: 'unpackaged'
    })
    expect(await web.check()).toBeUndefined()
    expect(await web.install()).toBeUndefined()
    expect(await web.setPrefs({ autoCheck: true })).toBeUndefined()
    expect(await web.openReleasePage()).toBeUndefined()
    const remove = web.onStatus(() => undefined)
    expect(typeof remove).toBe('function')
    expect(remove()).toBeUndefined()
  })

  // Moved from lib/backend.test.ts (aiBridge's dev:web stub), with the same expected values.
  it('answers ai outside the desktop app: off, no keychain, and every action needs the desktop', async () => {
    const web = bridge().ai
    expect(await web.status()).toMatchObject({ enabled: false, keychain: 'unavailable' })
    const needs = { ok: false, error: { code: 'needs-desktop' } }
    expect(await web.saveKey('openai', 'sk-abcdefgh')).toEqual(needs)
    expect(await web.listModels('openai')).toEqual(needs)
    expect(await web.test()).toEqual(needs)
    expect(await web.start({ kind: 'x', args: null })).toEqual(needs)
    expect(await web.digestLatest({ account: 'local', source: { kind: 'all' } })).toBeNull()
    expect(await web.summaryFor('f1:a')).toBeNull()
    expect(() => web.onJob(() => undefined)()).not.toThrow()
  })

  it('answers ai exactly: off, no keys, an unavailable keychain, nothing from desktop actions', async () => {
    expect((window as unknown as { api?: unknown }).api).toBeUndefined()
    expect(isDesktop('ai')).toBe(false)
    const web = bridge().ai
    expect(await web.status()).toStrictEqual({
      enabled: false,
      provider: null,
      model: null,
      hasKey: {
        anthropic: false,
        gemini: false,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
      keychain: 'unavailable'
    })
    const needs = { ok: false, error: { code: 'needs-desktop' } }
    expect(NEEDS_DESKTOP).toStrictEqual(needs)
    expect(await web.saveKey('openai', 'sk-abcdefgh')).toStrictEqual(needs)
    expect(await web.listModels('openai')).toStrictEqual(needs)
    expect(await web.test()).toStrictEqual(needs)
    expect(await web.start({ kind: 'x', args: null })).toStrictEqual(needs)
    expect(await web.digestLatest({ account: 'local', source: { kind: 'all' } })).toBeNull()
    expect(await web.summaryFor('f1:a')).toBeNull()
    expect(
      await web.setPrefs({ enabled: true, provider: null, models: {} } as never)
    ).toBeUndefined()
    expect(await web.removeKey('openai')).toBeUndefined()
    expect(await web.cancel('j1')).toBeUndefined()
    expect(web.onJob(() => undefined)()).toBeUndefined()
  })

  // Moved from lib/backend.test.ts (syncBridge's dev:web stub), with the same expected values.
  it('answers sync outside the desktop app: no statuses, signing in needs the desktop', async () => {
    expect((window as unknown as { api?: unknown }).api).toBeUndefined()
    expect(isDesktop('sync')).toBe(false)
    const web = bridge().sync
    expect(await web.status()).toStrictEqual([])
    expect(
      await web.verifyAndSave({ accountId: 'a', service: 'feedbin', secret: 's' })
    ).toStrictEqual({ ok: false, error: { code: 'needs-desktop' } })
    expect(await web.syncNow('a')).toBeUndefined()
    expect(await web.setAccounts([])).toBeUndefined()
    const failed = { kind: 'failed', why: 'needs-desktop' }
    expect(await web.edit('a', [{ kind: 'new-folder', name: 'A' }])).toStrictEqual(failed)
    expect(await web.retryEdit('a', 'e1')).toStrictEqual(failed)
    expect(await web.undoEdit('a', 'e1')).toStrictEqual({ ok: false, why: 'needs-desktop' })
    expect(await web.discardEdit('a', 'e1')).toStrictEqual({ ok: false, why: 'needs-desktop' })
    expect(await web.edits('a')).toStrictEqual([])
    expect(await web.online()).toBeUndefined()
    expect(web.onStatus(() => undefined)()).toBeUndefined()
  })

  it('has no refresh or proxy fallback: their callers pick a stand-in', () => {
    expect(WEB.refresh).toBeNull()
    expect(WEB.proxy).toBeNull()
    expect(bridge().refresh).toBeNull()
    expect(bridge().proxy).toBeNull()
  })

  it('types a capability with a fallback as non-null, and one without as nullable', () => {
    expectTypeOf(bridge().update).toEqualTypeOf<ApiOf<typeof update>>()
    expectTypeOf(bridge().refresh).toEqualTypeOf<ApiOf<typeof refresh> | null>()
    expectTypeOf(bridge().proxy).toEqualTypeOf<ApiOf<typeof proxy> | null>()
    // Never called: these only have to fail the type check.
    const misuse = (): void => {
      // @ts-expect-error a capability without a web fallback may be null
      void bridge().refresh.now()
      // @ts-expect-error every declared capability needs an entry, null or a fallback
      const missing = { update: WEB.update, refresh: null } satisfies WebFallbacks
      void missing
    }
    void misuse
  })
})
