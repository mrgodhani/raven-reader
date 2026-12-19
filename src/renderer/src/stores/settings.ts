import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import type { Settings } from '@shared/types'
import { defaultBackend } from '@/lib/backend'
import { createPersistence, type Persistence, type StorageBackend } from '@/lib/persist'
import { reportSaveError } from './saveNotice'
import { isPseudoCode } from '@shared/i18n/pseudo'
import { isLocaleCode } from '@shared/i18n/locales'
import { aiSlice, proxySlice, refreshSlice, updatesSlice } from '@shared/settingsMirror'
import { FONT_SIZE, defaultSettings, isReaderWidth } from './defaults'

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n))

function sanitize(s: Settings): Settings {
  s.reader.fontSize = clamp(
    Math.round(s.reader.fontSize) || FONT_SIZE.default,
    FONT_SIZE.min,
    FONT_SIZE.max
  )
  s.layout.sidebar = clamp(s.layout.sidebar, 17, 32)
  s.layout.list = clamp(s.layout.list, 28, 45)
  if (!['system', 'light', 'dark'].includes(s.theme)) s.theme = 'system'
  if (!isReaderWidth(s.reader.width)) s.reader.width = 'fixed'
  // Pseudo-locales are a development tool: a packaged build never keeps one.
  const known =
    s.language === 'system' ||
    isLocaleCode(s.language) ||
    (import.meta.env.DEV && isPseudoCode(s.language))
  if (!known) s.language = 'system'
  // Settings shows the value main actually uses; accounts are main's to repair, not ours.
  s.refresh = refreshSlice.repair(s.refresh)
  s.proxy = proxySlice.repair(s.proxy)
  s.updates = updatesSlice.repair(s.updates)
  s.ai = aiSlice.repair(s.ai)
  // The account last open, unless it has since been removed.
  if (s.account !== 'local' && !s.accounts.some((a) => a.id === s.account)) s.account = 'local'
  return s
}

/** Every preference the reader sets, saved as it changes and restored on the next launch. */
export const useSettingsStore = defineStore('settings', () => {
  const state = ref<Settings>(defaultSettings())
  const ready = ref(false)
  let persistence: Persistence<Settings> | null = null
  let stopWatch: (() => void) | null = null

  async function init(backend: StorageBackend = defaultBackend()): Promise<void> {
    persistence = createPersistence({
      key: 'settings',
      defaults: defaultSettings(),
      backend,
      onError: (e) => reportSaveError(e instanceof Error ? e : new Error(String(e)))
    })
    state.value = sanitize(await persistence.load())
    ready.value = true
    stopWatch?.()
    stopWatch = watch(state, (value) => persistence?.save(value), { deep: true })
  }

  async function flush(): Promise<void> {
    await persistence?.flush()
  }

  function reset<K extends keyof Settings>(key: K): void {
    state.value[key] = defaultSettings()[key]
  }

  return { state, ready, init, flush, reset }
})
