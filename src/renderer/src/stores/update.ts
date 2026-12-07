import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { UpdateStatus } from '@shared/update'
import { WEB_UPDATE_STATUS, updateBridge } from '@/lib/backend'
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
  let bridge = updateBridge()
  let stopListening: (() => void) | null = null
  let stopWatch: (() => void) | null = null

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
    bridge = updateBridge()
    try {
      status.value = await bridge.status()
    } catch (error) {
      console.warn('Couldn’t read the update status', error)
    }
    stopListening = bridge.onStatus((next) => {
      status.value = next
    })
    const push = (): void => {
      void bridge.setPrefs({ ...settings.state.updates }).catch(() => {})
    }
    push()
    stopWatch = watch(() => ({ ...settings.state.updates }), push)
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
    stopWatch?.()
    stopListening = null
    stopWatch = null
  }

  return { status, offer, installBlocked, init, check, install, openReleasePage, dispose }
})
