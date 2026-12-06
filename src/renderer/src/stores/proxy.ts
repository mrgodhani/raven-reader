import { defineStore } from 'pinia'
import { watch } from 'vue'
import { ravenApi } from '@/lib/backend'
import { useSettingsStore } from './settings'

/**
 * Tells the main process the reader's proxy choice, on load and on every change, the way the
 * refresh store does for the schedule. The password isn't part of it: it goes to the keychain and
 * main reads it from there. Under dev:web there is no main process, so nothing is sent.
 */
export const useProxyStore = defineStore('proxy', () => {
  const settings = useSettingsStore()
  let stopWatch: (() => void) | null = null

  /** Whether a main process is there to apply the proxy (false under dev:web). */
  const isDesktop = (): boolean => ravenApi()?.proxy !== undefined

  /** Sends the saved choice now. Also called after a password is saved or removed. */
  function push(): void {
    const api = ravenApi()?.proxy
    if (!api) return
    // Plain data: Pinia state is a Proxy, which Electron's IPC can't clone.
    void api.setPrefs({ ...settings.state.proxy }).catch(() => {})
  }

  function init(): void {
    dispose()
    push()
    stopWatch = watch(() => ({ ...settings.state.proxy }), push)
  }

  function dispose(): void {
    stopWatch?.()
    stopWatch = null
  }

  return {
    isDesktop,
    push,
    init,
    dispose
  }
})
