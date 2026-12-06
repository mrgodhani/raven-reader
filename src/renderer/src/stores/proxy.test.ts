import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProxyPrefs } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { useProxyStore } from './proxy'
import { useSettingsStore } from './settings'

function install(setPrefs: (p: ProxyPrefs) => Promise<void>): void {
  ;(window as unknown as { api?: unknown }).api = { proxy: { setPrefs } }
}

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
})
afterEach(() => {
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

  it('reports a bridge when there is one', () => {
    install(async () => {})
    expect(useProxyStore().isDesktop()).toBe(true)
  })
})
