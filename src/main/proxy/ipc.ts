// The one proxy call the renderer can make: tell the main process its choice. The argument goes to
// the settings mirror, which rebuilds it from known fields, so a hostile value is repaired rather
// than stored. The password never crosses the bridge; it goes to the secret store, and main reads
// it from there.
import type { IpcMain } from 'electron'

export interface ProxyHandlers {
  setPrefs(value: unknown): void
}

/**
 * `set` stores what the renderer sent (`mirror.set('proxy', value)`), or throws if it's refused.
 */
export function createProxyHandlers(set: (value: unknown) => void): ProxyHandlers {
  return { setPrefs: (value) => set(value) }
}

export function registerProxyIpc(ipc: Pick<IpcMain, 'handle'>, handlers: ProxyHandlers): void {
  ipc.handle('proxy:setPrefs', (_event, value: unknown) => handlers.setPrefs(value))
}
