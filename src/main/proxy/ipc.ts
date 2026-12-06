// The one proxy call the renderer can make: tell the main process its choice. The argument is
// rebuilt from known fields, so a hostile value is repaired rather than stored. The password never
// crosses the bridge; it goes to the secret store, and main reads it from there.
import type { IpcMain } from 'electron'
import type { ProxyPrefs } from '../../shared/types'
import { parseProxyPrefs } from './prefs'

export interface ProxyHandlers {
  setPrefs(value: unknown): void
}

export function createProxyHandlers(apply: (prefs: ProxyPrefs) => void): ProxyHandlers {
  return { setPrefs: (value) => apply(parseProxyPrefs(value)) }
}

export function registerProxyIpc(ipc: Pick<IpcMain, 'handle'>, handlers: ProxyHandlers): void {
  ipc.handle('proxy:setPrefs', (_event, value: unknown) => handlers.setPrefs(value))
}
