// The update preferences as the main process sees them: read from settings.json at startup
// (before any window exists, so a launch into the tray follows them) and replaced whenever the
// renderer reports a change. No Electron imports.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_UPDATE_PREFS, repairUpdatePrefs, type UpdatePrefs } from '../../shared/update'

/** What the renderer sent over the bridge: it must be an object, or the call is refused. */
export function parseUpdatePrefs(value: unknown): UpdatePrefs {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Invalid update settings')
  }
  return repairUpdatePrefs(value)
}

/** The saved choice, read synchronously at startup. A missing or damaged file means the defaults. */
export function readSavedUpdatePrefs(userDataDir: string): UpdatePrefs {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(userDataDir, 'raven', 'settings.json'), 'utf8')
    )
    return repairUpdatePrefs((parsed as { updates?: unknown } | null)?.updates)
  } catch {
    // no file yet, or not valid JSON: start from the defaults
    return { ...DEFAULT_UPDATE_PREFS }
  }
}
