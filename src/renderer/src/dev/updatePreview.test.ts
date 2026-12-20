import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '@shared/update'
import { activeOverrides, bridge, resetBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
import { useUpdateStore } from '@/stores/update'
import { applyUpdatePreview, parseUpdatePreview, previewUpdateBridge } from './updatePreview'

const NOW = new Date('2026-12-06T12:00:00Z')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  resetBridge()
  delete (window as unknown as { api?: unknown }).api
})

describe('parseUpdatePreview', () => {
  it('ignores a page with no ?update= or an unknown value', () => {
    expect(parseUpdatePreview('')).toBeNull()
    expect(parseUpdatePreview('?update=soon')).toBeNull()
  })

  it.each([
    ['uptodate', { phase: 'idle', lastCheckedAt: '2026-12-06T11:48:00.000Z' }],
    ['never', { phase: 'idle', lastCheckedAt: null }],
    ['checking', { phase: 'checking', lastCheckedAt: null }],
    ['downloading', { phase: 'downloading', version: '2.1.0', percent: 42 }],
    ['ready', { phase: 'ready', version: '2.1.0' }],
    ['error', { phase: 'error', error: { code: 'network' }, lastCheckedAt: null }]
  ])('opens %s on a self-updating Mac install', (value, phase) => {
    expect(parseUpdatePreview(`?update=${value}`)).toEqual({
      ...phase,
      current: '2.0.0',
      mode: 'auto',
      kind: 'mac'
    })
  })

  it('opens available as a .deb install by default, or a snap with &updatekind=snap', () => {
    expect(parseUpdatePreview('?update=available')).toEqual({
      phase: 'available',
      version: '2.1.0',
      current: '2.0.0',
      mode: 'notify',
      kind: 'deb'
    })
    expect(parseUpdatePreview('?update=available&updatekind=snap')).toMatchObject({
      mode: 'notify',
      kind: 'snap'
    })
  })

  it('shows any state on a .deb or snap install with &updatekind', () => {
    expect(parseUpdatePreview('?update=uptodate&updatekind=deb')).toMatchObject({
      phase: 'idle',
      mode: 'notify',
      kind: 'deb'
    })
    expect(parseUpdatePreview('?update=uptodate&updatekind=rpm')).toMatchObject({ kind: 'mac' })
  })

  it('opens disabled as a development build', () => {
    expect(parseUpdatePreview('?update=disabled')).toEqual({
      phase: 'disabled',
      reason: 'dev',
      current: '2.0.0',
      mode: 'none',
      kind: 'unpackaged'
    })
  })

  it('opens store as a Microsoft Store install, which the Store updates', () => {
    expect(parseUpdatePreview('?update=store')).toEqual({
      phase: 'disabled',
      reason: 'dev',
      current: '2.0.0',
      mode: 'none',
      kind: 'store'
    })
  })

  it('names the error with &updateerror, but not one that needs a status', () => {
    expect(parseUpdatePreview('?update=error&updateerror=proxy-auth')).toMatchObject({
      error: { code: 'proxy-auth' }
    })
    expect(parseUpdatePreview('?update=error&updateerror=http')).toMatchObject({
      error: { code: 'network' }
    })
    expect(parseUpdatePreview('?update=error&updateerror=nonsense')).toMatchObject({
      error: { code: 'network' }
    })
  })
})

describe('previewUpdateBridge', () => {
  it('answers its status and sends nothing', async () => {
    const start = parseUpdatePreview('?update=ready')!
    const bridge = previewUpdateBridge(start)
    expect(await bridge.status()).toEqual(start)
    await bridge.install()
    await bridge.openReleasePage()
    await bridge.setPrefs({ autoCheck: false })
    expect(await bridge.status()).toEqual(start)
  })

  it('walks a check through checking to up to date', async () => {
    const bridge = previewUpdateBridge(parseUpdatePreview('?update=never')!)
    const seen: UpdateStatus[] = []
    bridge.onStatus((s) => seen.push(s))
    await bridge.check()
    expect(seen.at(-1)?.phase).toBe('checking')
    await vi.advanceTimersByTimeAsync(1500)
    expect(seen.at(-1)).toMatchObject({ phase: 'idle', lastCheckedAt: expect.any(String) })
  })
})

describe('applyUpdatePreview', () => {
  it('puts the fake bridge where the update store looks, before it starts', async () => {
    setActivePinia(createPinia())
    await useSettingsStore().init(createMemoryBackend())
    expect(applyUpdatePreview('?update=ready')).toBe(true)
    await useUpdateStore().init()
    expect(useUpdateStore().offer).toEqual({ kind: 'ready', version: '2.1.0' })
  })

  it('leaves the rest of an existing bridge alone', async () => {
    const openExternal = vi.fn()
    ;(window as unknown as { api: unknown }).api = { openExternal }
    applyUpdatePreview('?update=checking')
    expect((window as unknown as { api: { openExternal: unknown } }).api.openExternal).toBe(
      openExternal
    )
    expect(await bridge().update.status()).toMatchObject({ phase: 'checking' })
  })

  it('does nothing without ?update=', () => {
    expect(applyUpdatePreview('?theme=dark')).toBe(false)
    expect(activeOverrides()).toEqual([])
    expect((window as unknown as { api?: unknown }).api).toBeUndefined()
  })

  it('BC1: ?update=ready shows the fake even when window.api is frozen', async () => {
    setActivePinia(createPinia())
    await useSettingsStore().init(createMemoryBackend())
    const real = {
      status: async () => ({
        phase: 'idle',
        lastCheckedAt: null,
        current: '9.9.9',
        mode: 'auto',
        kind: 'mac'
      }),
      check: async () => undefined,
      install: async () => undefined,
      setPrefs: async () => undefined,
      openReleasePage: async () => undefined,
      onStatus: () => () => undefined
    }
    // The real preload exposes a frozen object, so `w.api.update = bridge` is refused.
    Object.defineProperty(window, 'api', {
      value: Object.freeze({ update: real }),
      configurable: true
    })
    expect(applyUpdatePreview('?update=ready')).toBe(true)
    const store = useUpdateStore()
    await store.init()
    expect(store.status).toMatchObject({ phase: 'ready', version: '2.1.0' })
  })
})
