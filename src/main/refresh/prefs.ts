// The refresh preferences as the main process sees them: read from settings.json at startup (before
// any window exists) and replaced whenever the renderer reports a change. No Electron imports.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_REFRESH_PREFS, repairRefreshPrefs } from '../../shared/refresh'
import type { RefreshPrefs } from '../../shared/types'

export { DEFAULT_REFRESH_PREFS, repairRefreshPrefs }

/** What the renderer sent over the bridge: it must be an object, or the call is refused. */
export function parseRefreshPrefs(value: unknown): RefreshPrefs {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Invalid refresh settings')
  }
  return repairRefreshPrefs(value)
}

/** The saved schedule, read synchronously at startup. A missing or damaged file means the defaults. */
export function readSavedRefreshPrefs(userDataDir: string): RefreshPrefs {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(userDataDir, 'raven', 'settings.json'), 'utf8')
    )
    return repairRefreshPrefs((parsed as { refresh?: unknown } | null)?.refresh)
  } catch {
    // no file yet, or not valid JSON: start from the defaults
    return { ...DEFAULT_REFRESH_PREFS }
  }
}
