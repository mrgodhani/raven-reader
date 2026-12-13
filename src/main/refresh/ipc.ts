// The refresh calls the renderer can make. The prefs go to the settings mirror, which validates
// them; the status is pushed to every window by the service's `broadcast`, not pulled.
import type { RefreshStatus } from '../../shared/types'
import type { RefreshService } from '../../shared/refreshService'

export interface RefreshHandlers {
  now(): Promise<void>
  status(): RefreshStatus
  setPrefs(value: unknown): void
}

/**
 * `set` stores what the renderer sent (`mirror.set('refresh', value)`), or throws if it's
 * refused.
 */
export function createRefreshHandlers(
  service: RefreshService,
  set: (value: unknown) => void
): RefreshHandlers {
  return {
    now: () => service.refreshNow(),
    status: () => service.status(),
    setPrefs: (value) => set(value)
  }
}
