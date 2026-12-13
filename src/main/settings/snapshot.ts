// One read of settings.json at startup for everything main needs before any window exists. No
// Electron imports, so it is tested in plain Node.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { savedLanguageFrom, type SavedLanguage } from '../i18n'
import { MAIN_SLICES, type MainMirroredKey, type MainMirroredValues } from './slices'

/** The saved settings main starts from: each mirrored slice, repaired, and the language. */
export type SavedSettings = MainMirroredValues & { language: SavedLanguage }

/**
 * Reads `<userData>/raven/settings.json` once and repairs each slice from it. A missing or damaged
 * file gives every default and System; a damaged slice gives only its own default.
 */
export function readSavedSettings(
  userDataDir: string,
  read: (path: string) => string = (path) => readFileSync(path, 'utf8')
): SavedSettings {
  let root: unknown
  try {
    root = JSON.parse(read(join(userDataDir, 'raven', 'settings.json')))
  } catch {
    // no file yet, or not valid JSON: start from the defaults
    return { ...defaultSlices(), language: 'system' }
  }
  const from = (root as Record<string, unknown> | null) ?? undefined
  const saved: MainMirroredValues = {
    refresh: readSlice('refresh', from),
    proxy: readSlice('proxy', from),
    updates: readSlice('updates', from),
    ai: readSlice('ai', from),
    accounts: readSlice('accounts', from)
  }
  return { ...saved, language: savedLanguageFrom(root) }
}

function readSlice<K extends MainMirroredKey>(
  key: K,
  root: Record<string, unknown> | undefined
): MainMirroredValues[K] {
  const slice = MAIN_SLICES[key]
  try {
    return slice.repair(root?.[key])
  } catch {
    return slice.defaults()
  }
}

function defaultSlices(): MainMirroredValues {
  return {
    refresh: MAIN_SLICES.refresh.defaults(),
    proxy: MAIN_SLICES.proxy.defaults(),
    updates: MAIN_SLICES.updates.defaults(),
    ai: MAIN_SLICES.ai.defaults(),
    accounts: MAIN_SLICES.accounts.defaults()
  }
}
