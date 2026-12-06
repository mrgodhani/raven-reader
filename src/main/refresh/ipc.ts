// The refresh calls the renderer can make. Inputs are validated here; the status is pushed to every
// window by the service's `broadcast`, not pulled.
import { ipcMain } from 'electron'
import type { RefreshStatus } from '../../shared/types'
import { parseRefreshPrefs } from './prefs'
import type { RefreshService } from '../../shared/refreshService'

export interface RefreshHandlers {
  now(): Promise<void>
  status(): RefreshStatus
  setPrefs(value: unknown): void
}

export function createRefreshHandlers(service: RefreshService): RefreshHandlers {
  return {
    now: () => service.refreshNow(),
    status: () => service.status(),
    setPrefs: (value) => service.setPrefs(parseRefreshPrefs(value))
  }
}

export function registerRefreshIpc(service: RefreshService): void {
  const h = createRefreshHandlers(service)
  ipcMain.handle('refresh:now', () => h.now())
  ipcMain.handle('refresh:status', () => h.status())
  ipcMain.handle('refresh:setPrefs', (_event, value: unknown) => h.setPrefs(value))
}
