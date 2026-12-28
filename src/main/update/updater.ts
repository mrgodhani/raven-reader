// The one file that talks to electron-updater (update.arch.test.ts keeps it that way). It turns
// the library's autoUpdater into the UpdaterPort the update service uses, in auto mode only:
// macOS (Squirrel.Mac, zip) and the AppImage.
import { autoUpdater } from 'electron-updater'
import type { UpdaterEvents, UpdaterPort } from './service'

/**
 * The Chromium partition electron-updater sends its requests through (its NET_SESSION_NAME).
 * Raven applies the proxy to it as well as to the default session.
 */
export const UPDATER_SESSION = 'electron-updater'

/** The part of electron-updater's AppUpdater this adapter uses. */
export interface AutoUpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowDowngrade: boolean
  allowPrerelease: boolean
  forceDevUpdateConfig: boolean
  logger: unknown
  requestHeaders: Record<string, string> | null
  checkForUpdates(): Promise<{
    isUpdateAvailable: boolean
    updateInfo: { version: string }
    downloadPromise?: Promise<unknown> | null
  } | null>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  on(event: string, listener: (...args: unknown[]) => void): unknown
}

export type LoginCallback = (username?: string, password?: string) => void

export interface ElectronUpdaterOptions {
  /** The running version; a stable one is kept off pre-releases. */
  current: string
  /** RAVEN_UPDATE_DEV: a development build reads dev-app-update.yml. */
  dev: boolean
  /** An authenticating proxy asking for credentials on an update request. */
  onLogin?: (authInfo: Electron.AuthInfo, callback: LoginCallback) => void
}

// electron-updater logs every step at info level; Raven keeps only what may need attention.
const logger = {
  info: () => {},
  debug: () => {},
  warn: (message: unknown) => console.warn('[update]', message),
  error: (message: unknown) => console.error('[update]', message)
}

export function electronAutoUpdater(): AutoUpdaterLike {
  return autoUpdater as unknown as AutoUpdaterLike
}

export function createElectronUpdater(
  updater: AutoUpdaterLike,
  options: ElectronUpdaterOptions
): UpdaterPort {
  updater.autoDownload = true
  updater.autoInstallOnAppQuit = true
  updater.allowDowngrade = false
  // A pre-release install keeps electron-updater's default, which offers it newer pre-releases.
  if (!options.current.includes('-')) updater.allowPrerelease = false
  updater.forceDevUpdateConfig = options.dev
  updater.logger = logger
  // electron-updater makes a random ID per install, for staged rollouts Raven doesn't use, and adds
  // it to every check. These headers win over its own, so every install sends the same value.
  updater.requestHeaders = { 'x-user-staging-id': 'none' }

  updater.on('login', (...args) => {
    const [authInfo, callback] = args as [Electron.AuthInfo, LoginCallback]
    if (options.onLogin) options.onLogin(authInfo, callback)
    else callback()
  })

  return {
    async check() {
      const result = await updater.checkForUpdates()
      if (!result?.isUpdateAvailable) return null
      // A failed download is reported through the 'error' event; this keeps it from also
      // surfacing as an unhandled rejection.
      result.downloadPromise?.catch(() => {})
      return { version: result.updateInfo.version }
    },
    quitAndInstall() {
      updater.quitAndInstall(false, true)
    },
    on(events: UpdaterEvents) {
      updater.on('download-progress', (progress) =>
        events.onProgress((progress as { percent: number }).percent)
      )
      updater.on('update-downloaded', (info) =>
        events.onDownloaded((info as { version: string }).version)
      )
      updater.on('error', (error) => events.onError(error))
    }
  }
}
