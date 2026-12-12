// The sync accounts as the main process sees them: read from settings.json at startup (before any
// window exists, as `refresh/prefs.ts` reads the schedule) and replaced whenever the renderer sends
// its list. Every account is rebuilt from known fields; the secret is never part of it. No Electron
// imports.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanAccountRefs } from '../../shared/sync/accountRefs'
import type { SyncAccountRef } from '../../shared/sync/types'

export {
  cleanAccountRef,
  cleanAccountRefs,
  isAccountId,
  userServerUrl,
  userServerUrlFor
} from '../../shared/sync/accountRefs'

/** The saved accounts, read synchronously at startup. A missing or damaged file means none. */
export function readSavedAccounts(userDataDir: string): SyncAccountRef[] {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(userDataDir, 'raven', 'settings.json'), 'utf8')
    )
    return cleanAccountRefs((parsed as { accounts?: unknown } | null)?.accounts)
  } catch {
    // no file yet, or not valid JSON: no accounts until the renderer says otherwise
    return []
  }
}
