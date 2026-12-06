// How this copy of Raven Reader was installed, which decides whether it can update itself.
// Decided once at startup. No Electron imports: the caller passes what it read.
import type { InstallKind } from '../../shared/update'

export interface InstallFacts {
  platform: NodeJS.Platform
  isPackaged: boolean
  env: Record<string, string | undefined>
}

export function detectInstallKind(facts: InstallFacts): InstallKind {
  const { platform, env } = facts
  if (platform !== 'darwin' && platform !== 'linux') {
    throw new Error('Raven Reader updates itself on macOS and Linux only')
  }
  // RAVEN_UPDATE_DEV lets a development build check against the real releases.
  if (!facts.isPackaged) {
    if (env.RAVEN_UPDATE_DEV !== '1') return 'unpackaged'
    return platform === 'darwin' ? 'mac' : 'appimage'
  }
  if (platform === 'darwin') return 'mac'
  if (env.SNAP) return 'snap'
  if (env.APPIMAGE) return 'appimage'
  // A .deb (electron-builder also writes resources/package-type into one, but every other
  // packaged Linux build is a custom build Raven doesn't publish): either way, notify only.
  return 'deb'
}
