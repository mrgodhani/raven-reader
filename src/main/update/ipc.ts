// The update calls the renderer can make. Only setPrefs takes an argument, and it goes to the
// settings mirror, which rebuilds it from known fields. The release page is built here from the
// version the service found, so the renderer never hands the main process an address to open.
// Status reaches every window through the service's broadcast ('update:status').
import type { IpcMain } from 'electron'
import { releasePageUrl, type UpdateStatus } from '../../shared/update'
import type { UpdateService } from './service'

export interface UpdateHandlers {
  status(): UpdateStatus
  check(): Promise<void>
  install(): void
  setPrefs(value: unknown): void
  openReleasePage(): Promise<void>
}

export function createUpdateHandlers(
  service: UpdateService,
  openExternal: (url: string) => Promise<unknown>,
  /** Stores what the renderer sent (`mirror.set('updates', value)`), or throws if it's refused. */
  set: (value: unknown) => void
): UpdateHandlers {
  return {
    status: () => service.status(),
    check: () => service.check(),
    install: () => service.install(),
    setPrefs: (value) => set(value),
    openReleasePage: async () => {
      const status = service.status()
      const version = 'version' in status ? status.version : status.current
      await openExternal(releasePageUrl(version))
    }
  }
}

export function registerUpdateIpc(ipc: Pick<IpcMain, 'handle'>, handlers: UpdateHandlers): void {
  ipc.handle('update:status', () => handlers.status())
  ipc.handle('update:check', () => handlers.check())
  ipc.handle('update:install', () => handlers.install())
  ipc.handle('update:setPrefs', (_event, value: unknown) => handlers.setPrefs(value))
  ipc.handle('update:openReleasePage', () => handlers.openReleasePage())
}
