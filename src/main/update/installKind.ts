// How this copy of Raven Reader was installed, which decides whether it can update itself.
// Decided once at startup. No Electron imports: the caller passes what it read.
import type { InstallKind } from '../../shared/update'

export interface InstallFacts {
  platform: NodeJS.Platform
  isPackaged: boolean
  /** `process.windowsStore`: true inside an MSIX package. */
  windowsStore: boolean
  /** `resources/app-update.yml` exists: electron-updater can't check without it. */
  hasUpdateConfig: boolean
  env: Record<string, string | undefined>
}

export function detectInstallKind(facts: InstallFacts): InstallKind {
  const { platform, env } = facts
  if (platform === 'win32') {
    // The Store installs and updates a Windows build; any other Windows build never checks.
    return facts.isPackaged && facts.windowsStore ? 'store' : 'unpackaged'
  }
  if (platform !== 'darwin' && platform !== 'linux') {
    throw new Error('Raven Reader runs on macOS, Linux and Windows only')
  }
  // RAVEN_UPDATE_DEV lets a development build check against the real releases.
  if (!facts.isPackaged) {
    if (env.RAVEN_UPDATE_DEV !== '1') return 'unpackaged'
    return platform === 'darwin' ? 'mac' : 'appimage'
  }
  // electron-builder writes the update config only into a dmg or zip build. A local `--dir` build
  // (npm run build:unpack) copied into Applications has none, and every check would fail.
  if (platform === 'darwin') return facts.hasUpdateConfig ? 'mac' : 'unpackaged'
  if (env.SNAP) return 'snap'
  if (env.APPIMAGE) return 'appimage'
  // A .deb (electron-builder also writes resources/package-type into one, but every other
  // packaged Linux build is a custom build Raven doesn't publish): either way, notify only.
  return 'deb'
}
