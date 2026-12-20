import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProxyPrefs } from '@shared/types'
import { resetBridge, setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { useProxyStore } from './proxy'
import { useSettingsStore } from './settings'

function install(setPrefs: (p: ProxyPrefs) => Promise<void>): void {
  setBridge({ proxy: { setPrefs } })
}

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
})
afterEach(() => {
  resetBridge()
  delete (window as unknown as { api?: unknown }).api
})

describe('proxy store', () => {
  it('tells the main process the saved choice on load, as plain data', async () => {
    const setPrefs = vi.fn(async (p: ProxyPrefs) => void structuredClone(p))
    install(setPrefs)
    useProxyStore().init()
    expect(setPrefs).toHaveBeenCalledTimes(1)
    expect(setPrefs).toHaveBeenCalledWith(useSettingsStore().state.proxy)
  })

  it('pushes again on every change, and the password is never in what is sent', async () => {
    const setPrefs = vi.fn<(prefs: ProxyPrefs) => Promise<void>>(async () => {})
    install(setPrefs)
    const store = useProxyStore()
    store.init()
    const settings = useSettingsStore()
    settings.state.proxy.mode = 'manual'
    settings.state.proxy.host = 'proxy.example'
    await nextTick()
    const last = setPrefs.mock.calls.at(-1)?.[0] as unknown as Record<string, unknown>
    expect(last).toMatchObject({ mode: 'manual', host: 'proxy.example' })
    expect(Object.keys(last)).not.toContain('password')
  })

  it('pushes on demand, for a password saved or removed that changes no field', async () => {
    const setPrefs = vi.fn(async () => {})
    install(setPrefs)
    const store = useProxyStore()
    store.init()
    setPrefs.mockClear()
    store.push()
    expect(setPrefs).toHaveBeenCalledTimes(1)
  })

  it('sends now and waits, so a caller can be sure main has the current choice', async () => {
    let finish = (): void => {}
    const setPrefs = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    install(setPrefs)
    const store = useProxyStore()
    store.init()
    setPrefs.mockClear()
    let done = false
    const waiting = store.pushNow().then(() => (done = true))
    await nextTick()
    expect(setPrefs).toHaveBeenCalledTimes(1)
    expect(done).toBe(false)
    finish()
    await waiting
    expect(done).toBe(true)
  })

  it('rejects from pushNow when the send fails, and resolves when there is no main process', async () => {
    install(async () => {
      throw new Error('bridge down')
    })
    const store = useProxyStore()
    store.init()
    await expect(store.pushNow()).rejects.toThrow('bridge down')
    resetBridge()
    delete (window as unknown as { api?: unknown }).api
    await expect(useProxyStore().pushNow()).resolves.toBeUndefined()
  })

  it('stops pushing once disposed', async () => {
    const setPrefs = vi.fn(async () => {})
    install(setPrefs)
    const store = useProxyStore()
    store.init()
    store.dispose()
    setPrefs.mockClear()
    useSettingsStore().state.proxy.host = 'later.example'
    await nextTick()
    expect(setPrefs).not.toHaveBeenCalled()
  })

  it('does nothing without a bridge (dev:web) and says so', () => {
    const store = useProxyStore()
    expect(() => store.init()).not.toThrow()
    expect(store.isDesktop()).toBe(false)
  })

  it('sends two pushes when a password is removed and then saved, the second with hasPassword', async () => {
    const setPrefs = vi.fn<(prefs: ProxyPrefs) => Promise<void>>(async () => {})
    install(setPrefs)
    const settings = useSettingsStore()
    settings.state.proxy.hasPassword = true
    useProxyStore().init()
    setPrefs.mockClear()
    settings.state.proxy.hasPassword = false
    await nextTick()
    settings.state.proxy.hasPassword = true
    await nextTick()
    expect(setPrefs).toHaveBeenCalledTimes(2)
    expect(setPrefs.mock.calls[0][0].hasPassword).toBe(false)
    expect(setPrefs.mock.calls[1][0].hasPassword).toBe(true)
  })

  it('sends nothing on init, change or push without a bridge (dev:web)', async () => {
    // A bridge exists but has no `proxy` member: the store must treat it as no desktop.
    ;(window as unknown as { api?: unknown }).api = { settings: {}, sync: {} }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const store = useProxyStore()
      expect(() => store.init()).not.toThrow()
      useSettingsStore().state.proxy.host = 'x.example'
      await nextTick()
      expect(() => store.push()).not.toThrow()
      expect(store.isDesktop()).toBe(false)
      expect(errors).not.toHaveBeenCalled()
    } finally {
      errors.mockRestore()
    }
  })

  it('logs a rejected send once instead of swallowing it', async () => {
    const failure = new Error('main is gone')
    install(vi.fn(async () => Promise.reject(failure)))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      useProxyStore().init()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(errors).toHaveBeenCalledTimes(1)
      expect(errors).toHaveBeenCalledWith('Couldn’t send the proxy settings', failure)
    } finally {
      errors.mockRestore()
    }
  })

  it('reports a bridge when there is one', () => {
    install(async () => {})
    expect(useProxyStore().isDesktop()).toBe(true)
  })

  // Characterisation (spec-bridge-capabilities, rows 7 and 8): behaviour as it is today.
  it('logs a rejected on-demand push instead of throwing', async () => {
    const setPrefs = vi.fn<(prefs: ProxyPrefs) => Promise<void>>(async () => {})
    install(setPrefs)
    const store = useProxyStore()
    store.init()
    const failure = new Error('main is gone')
    setPrefs.mockReset()
    setPrefs.mockRejectedValue(failure)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(() => store.push()).not.toThrow()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(errors).toHaveBeenCalledTimes(1)
      expect(errors).toHaveBeenCalledWith('Couldn’t send the proxy settings', failure)
    } finally {
      errors.mockRestore()
    }
  })

  it('sends a copy structured clone accepts, on load, on change and on push', async () => {
    const seen: ProxyPrefs[] = []
    install(async (p) => void seen.push(structuredClone(p)))
    const store = useProxyStore()
    store.init()
    useSettingsStore().state.proxy.host = 'p.example'
    await nextTick()
    store.push()
    expect(seen).toHaveLength(3)
    expect(seen.at(-1)?.host).toBe('p.example')
  })
})
