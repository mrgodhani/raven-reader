import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { UpdateStatus } from '@shared/update'
import { mirrorSetting, type MirroredSetting } from '@/lib/mirrorSetting'
import { bridge as port } from '@/lib/bridge/port'
import { WEB_UPDATE_STATUS } from '@/lib/bridge/web'
import { useOpmlImportStore } from './opmlImport'
import { useSettingsStore } from './settings'

/** What the sidebar offers: a downloaded update to restart into, or a newer version to download. */
export type UpdateOffer = { kind: 'ready' | 'available'; version: string }

/**
 * Application updates, owned by the main process (spec/SPEC-auto-update.md). This store shows
 * its status, tells it the reader's preference on load and on every change, and passes the
 * reader's actions on. Under dev:web the status is `disabled` and nothing is sent.
 */
export const useUpdateStore = defineStore('update', () => {
  const settings = useSettingsStore()
  const importer = useOpmlImportStore()
  const status = ref<UpdateStatus>({ ...WEB_UPDATE_STATUS })
  let bridge = port().update
  let stopListening: (() => void) | null = null
  let mirror: MirroredSetting | null = null

  const offer = computed<UpdateOffer | null>(() => {
    const s = status.value
    if (s.phase === 'ready') return { kind: 'ready', version: s.version }
    if (s.phase === 'available') return { kind: 'available', version: s.version }
    return null
  })
  /** Restarting would abandon the feed checks of an OPML import that is still running. */
  const installBlocked = computed(() => importer.phase === 'importing')

  async function init(): Promise<void> {
    dispose()
    bridge = port().update
    try {
      status.value = await bridge.status()
    } catch (error) {
      console.warn('Couldn’t read the update status', error)
    }
    stopListening = bridge.onStatus((next) => {
      status.value = next
    })
    mirror = mirrorSetting({
      label: 'update settings',
      source: () => settings.state.updates,
      send: (prefs) => bridge.setPrefs(prefs)
    })
  }

  function check(): Promise<void> {
    return bridge.check()
  }

  async function install(): Promise<void> {
    if (installBlocked.value) return
    await bridge.install()
  }

  function openReleasePage(): Promise<void> {
    return bridge.openReleasePage()
  }

  function dispose(): void {
    stopListening?.()
    mirror?.stop()
    stopListening = null
    mirror = null
  }

  return { status, offer, installBlocked, init, check, install, openReleasePage, dispose }
})
