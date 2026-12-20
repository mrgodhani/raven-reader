import { defineStore } from 'pinia'
import { bridge, isDesktop as desktop } from '@/lib/bridge/port'
import { mirrorSetting, type MirroredSetting } from '@/lib/mirrorSetting'
import { useSettingsStore } from './settings'

const FAILED = 'Couldn’t send the proxy settings'

/**
 * Tells the main process the reader's proxy choice, on load and on every change, the way the
 * refresh store does for the schedule. The password isn't part of it: it goes to the keychain and
 * main reads it from there. Under dev:web there is no main process, so nothing is sent.
 */
export const useProxyStore = defineStore('proxy', () => {
  const settings = useSettingsStore()
  let mirror: MirroredSetting | null = null

  /** Whether a main process is there to apply the proxy (false under dev:web). */
  const isDesktop = (): boolean => desktop('proxy')

  /** Sends the saved choice now, even if nothing changed. A failure is logged, never thrown. */
  function push(): void {
    const api = bridge().proxy
    if (!api) return
    // Plain data: Pinia state is a Proxy, which Electron's IPC can't clone.
    const sent = mirror ? mirror.push() : Promise.resolve(api.setPrefs({ ...settings.state.proxy }))
    sent.catch((error) => console.error(FAILED, error))
  }

  /** Like `push`, but waits for main to have it and rejects if the send fails. */
  async function pushNow(): Promise<void> {
    const api = bridge().proxy
    if (!api) return
    await (mirror ? mirror.push() : api.setPrefs({ ...settings.state.proxy }))
  }

  function init(): void {
    dispose()
    const api = bridge().proxy
    if (!api) return
    mirror = mirrorSetting({
      label: 'proxy settings',
      source: () => settings.state.proxy,
      send: (prefs) => api.setPrefs(prefs)
    })
  }

  function dispose(): void {
    mirror?.stop()
    mirror = null
  }

  return {
    isDesktop,
    push,
    pushNow,
    init,
    dispose
  }
})
