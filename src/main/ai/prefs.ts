// The AI preferences as the main process sees them: read from settings.json at startup, before
// any window exists, and replaced whenever the renderer reports a change. No Electron imports.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { repairAiPrefs } from '../../shared/ai/prefs'
import { defaultAiPrefs, type AiPrefs } from '../../shared/ai/types'

export { repairAiPrefs }

/** What the renderer sent over the bridge: it must be an object, or the call is refused. */
export function parseAiPrefs(value: unknown): AiPrefs {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Invalid AI settings')
  }
  return repairAiPrefs(value)
}

/** The saved preferences, read synchronously at startup. A missing or damaged file means the defaults. */
export function readSavedAiPrefs(userDataDir: string): AiPrefs {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(userDataDir, 'raven', 'settings.json'), 'utf8')
    )
    return repairAiPrefs((parsed as { ai?: unknown } | null)?.ai)
  } catch {
    // no file yet, or not valid JSON: AI starts off
    return defaultAiPrefs()
  }
}
