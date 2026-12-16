import type { ProfileName } from './db/profile'

export interface SingleInstancePort {
  profile: ProfileName
  /** Electron's `app.requestSingleInstanceLock()`: false when another copy already holds it. */
  requestLock: () => boolean
  /** Electron's `second-instance` event, fired in the copy that holds the lock. */
  onSecondInstance: (listener: () => void) => void
  quit: () => void
}

/**
 * Only one Raven runs per library, so two refresh timers, two sync queues and two writers never
 * share `raven.db`. The copy that finds the lock taken quits, and the running copy shows its window.
 * The sample profile has its own database and is let through so it can run beside the real one.
 * Returns whether this copy goes on starting.
 */
export function claimSingleInstance(port: SingleInstancePort, reveal: () => void): boolean {
  if (port.profile === 'sample') return true
  if (!port.requestLock()) {
    port.quit()
    return false
  }
  port.onSecondInstance(reveal)
  return true
}
