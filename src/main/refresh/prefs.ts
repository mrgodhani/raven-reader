// The refresh preferences as the main process sees them: read from settings.json at startup (before
// any window exists) and replaced whenever the renderer reports a change. No Electron imports.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RefreshPrefs } from '../../shared/types'

export const DEFAULT_REFRESH_PREFS: RefreshPrefs = {
  mode: 'interval',
  intervalMinutes: 30,
  cron: '0 7 * * *',
  keepRunning: true
}

const MODES: readonly RefreshPrefs['mode'][] = ['interval', 'cron', 'manual']
const MAX_INTERVAL_MINUTES = 31 * 24 * 60
const MAX_CRON_LENGTH = 120

/** Repairs one field at a time: whatever isn't usable falls back to the default. */
export function repairRefreshPrefs(value: unknown): RefreshPrefs {
  const o = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const interval =
    typeof o.intervalMinutes === 'number' && Number.isFinite(o.intervalMinutes)
      ? Math.round(o.intervalMinutes)
      : NaN
  return {
    mode: MODES.includes(o.mode as RefreshPrefs['mode'])
      ? (o.mode as RefreshPrefs['mode'])
      : DEFAULT_REFRESH_PREFS.mode,
    intervalMinutes:
      interval >= 1 && interval <= MAX_INTERVAL_MINUTES
        ? interval
        : DEFAULT_REFRESH_PREFS.intervalMinutes,
    cron:
      typeof o.cron === 'string' && o.cron.trim().length > 0 && o.cron.length <= MAX_CRON_LENGTH
        ? o.cron.trim()
        : DEFAULT_REFRESH_PREFS.cron,
    keepRunning:
      typeof o.keepRunning === 'boolean' ? o.keepRunning : DEFAULT_REFRESH_PREFS.keepRunning
  }
}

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
