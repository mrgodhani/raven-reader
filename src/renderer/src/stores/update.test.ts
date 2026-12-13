import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdatePhase, UpdateStatus } from '@shared/update'
import { resetBridge, setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { useOpmlImportStore } from './opmlImport'
import { useSettingsStore } from './settings'
import { WEB_UPDATE_STATUS } from '@/lib/bridge/web'
import { useUpdateStore } from './update'

const status = (phase: UpdatePhase, over: Partial<UpdateStatus> = {}): UpdateStatus =>
  ({ ...phase, current: '2.0.0', mode: 'auto', kind: 'mac', ...over }) as UpdateStatus

function fakeBridge(initial: UpdateStatus = status({ phase: 'idle', lastCheckedAt: null })) {
  let listener: (s: UpdateStatus) => void = () => {}
  const update = {
    status: vi.fn(async () => initial),
    check: vi.fn(async () => undefined),
    install: vi.fn(async () => undefined),
    setPrefs: vi.fn(async () => undefined),
    openReleasePage: vi.fn(async () => undefined),
    onStatus: vi.fn((cb: (s: UpdateStatus) => void) => {
      listener = cb
      return () => undefined
    })
  }
  setBridge({ update })
  return { update, emit: (s: UpdateStatus) => listener(s) }
}

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
})

afterEach(() => {
  resetBridge()
})

describe('update store', () => {
  it('logs a rejected setPrefs once', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { update } = fakeBridge()
      const failure = new Error('bridge down')
      update.setPrefs.mockRejectedValue(failure)
      await useUpdateStore().init()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(error).toHaveBeenCalledTimes(1)
      expect(error).toHaveBeenCalledWith('Couldn’t send the update settings', failure)
    } finally {
      error.mockRestore()
    }
  })

  it('holds the status from the bridge and follows broadcasts', async () => {
    const { emit } = fakeBridge(status({ phase: 'idle', lastCheckedAt: '2026-12-06T10:00:00Z' }))
    const store = useUpdateStore()
    await store.init()
    expect(store.status).toMatchObject({ phase: 'idle', lastCheckedAt: '2026-12-06T10:00:00Z' })
    emit(status({ phase: 'ready', version: '2.1.0' }))
    expect(store.status).toMatchObject({ phase: 'ready', version: '2.1.0' })
  })

  it('tells the main process the preference on load and on every change, as plain data', async () => {
    const { update } = fakeBridge()
    const settings = useSettingsStore()
    await useUpdateStore().init()
    expect(update.setPrefs).toHaveBeenLastCalledWith({ autoCheck: true })
    settings.state.updates.autoCheck = false
    await nextTick()
    expect(update.setPrefs).toHaveBeenLastCalledWith({ autoCheck: false })
    const sent = update.setPrefs.mock.calls.at(-1)?.[0 as never]
    expect(JSON.parse(JSON.stringify(sent))).toEqual(sent)
  })

  it('passes check, install and the release page through', async () => {
    const { update } = fakeBridge(status({ phase: 'ready', version: '2.1.0' }))
    const store = useUpdateStore()
    await store.init()
    await store.check()
    await store.install()
    await store.openReleasePage()
    expect(update.check).toHaveBeenCalled()
    expect(update.install).toHaveBeenCalled()
    expect(update.openReleasePage).toHaveBeenCalled()
  })

  it('offers only a ready or available version to the sidebar', async () => {
    const { emit } = fakeBridge()
    const store = useUpdateStore()
    await store.init()
    expect(store.offer).toBeNull()
    for (const phase of [
      { phase: 'checking', lastCheckedAt: null },
      { phase: 'downloading', version: '2.1.0', percent: 40 },
      { phase: 'error', error: { code: 'network' }, lastCheckedAt: null }
    ] as UpdatePhase[]) {
      emit(status(phase))
      expect(store.offer).toBeNull()
    }
    emit(status({ phase: 'ready', version: '2.1.0' }))
    expect(store.offer).toEqual({ kind: 'ready', version: '2.1.0' })
    emit(status({ phase: 'available', version: '2.1.0' }, { mode: 'notify', kind: 'deb' }))
    expect(store.offer).toEqual({ kind: 'available', version: '2.1.0' })
  })

  it('holds off restarting while an OPML import is running', async () => {
    const { update } = fakeBridge(status({ phase: 'ready', version: '2.1.0' }))
    const store = useUpdateStore()
    await store.init()
    const importer = useOpmlImportStore()
    importer.phase = 'importing'
    expect(store.installBlocked).toBe(true)
    await store.install()
    expect(update.install).not.toHaveBeenCalled()
    importer.phase = 'done'
    expect(store.installBlocked).toBe(false)
  })

  it('is disabled outside the desktop app, and sends nothing', async () => {
    const store = useUpdateStore()
    await store.init()
    expect(store.status).toMatchObject({ phase: 'disabled', reason: 'web', mode: 'none' })
    await store.check()
    await store.install()
  })

  it('keeps the disabled status when the bridge can’t answer', async () => {
    const { update } = fakeBridge()
    update.status.mockRejectedValueOnce(new Error('no handler'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = useUpdateStore()
    await store.init()
    expect(store.status.phase).toBe('disabled')
  })

  // Characterisation (spec-bridge-capabilities, rows 7, 8 and 11): behaviour as it is today.
  it('sends the update prefs as a copy structured clone accepts (main keeps only autoCheck)', async () => {
    const { update } = fakeBridge()
    await useUpdateStore().init()
    const sent = update.setPrefs.mock.calls[0][0 as never] as unknown
    expect(sent).toEqual({ autoCheck: true })
    expect(() => structuredClone(sent)).not.toThrow()
    useSettingsStore().state.updates.autoCheck = false
    await nextTick()
    expect(() => structuredClone(update.setPrefs.mock.calls.at(-1)?.[0 as never])).not.toThrow()
  })

  it('under dev:web shows the web status and its actions are harmless no-ops', async () => {
    expect((window as unknown as { api?: unknown }).api).toBeUndefined()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const store = useUpdateStore()
      await store.init()
      expect(store.status).toEqual(WEB_UPDATE_STATUS)
      expect(store.offer).toBeNull()
      await expect(store.check()).resolves.toBeUndefined()
      await expect(store.install()).resolves.toBeUndefined()
      await expect(store.openReleasePage()).resolves.toBeUndefined()
      useSettingsStore().state.updates.autoCheck = false
      await nextTick()
      expect(store.status).toEqual(WEB_UPDATE_STATUS)
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })
})
