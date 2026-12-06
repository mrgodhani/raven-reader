// The sync accounts as the main process sees them: read from settings.json at startup (before any
// window exists, as `refresh/prefs.ts` reads the schedule) and replaced whenever the renderer sends
// its list. Every account is rebuilt from known fields; the secret is never part of it. No Electron
// imports.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { normaliseServerUrl } from '../../shared/sync/serverUrl'
import { serviceOf } from '../../shared/sync/services'
import { parseAccountRefs, type SyncAccountRef } from '../../shared/sync/types'
import { isSafeExternalUrl } from '../../shared/url'

const MAX_SERVER_URL = 2048
/** An account id is part of its secret's name (`account.<id>`), so it must fit the store's rule. */
const ACCOUNT_ID = /^[a-z0-9][a-z0-9-]{0,199}$/

export const isAccountId = (value: unknown): value is string =>
  typeof value === 'string' && ACCOUNT_ID.test(value)

/** A user's own server: an http(s) address with a host and no user name or password, trimmed. */
export function userServerUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed.length > MAX_SERVER_URL || !isSafeExternalUrl(trimmed)) return null
  const url = new URL(trimmed)
  if (!url.hostname || url.username !== '' || url.password !== '') return null
  return trimmed
}

/**
 * A user server for a service: a plain web address (`userServerUrl`), with the endpoint paths a
 * reader may paste taken off (`normaliseServerUrl`), so main talks to the address it saves.
 */
export function userServerUrlFor(service: SyncAccountRef['service'], raw: unknown): string | null {
  const url = userServerUrl(raw)
  return url === null ? null : normaliseServerUrl(service, url)
}

/**
 * One account, made safe to use: a fixed-server service always talks to its own origin, whatever
 * was saved or sent, and a user server must be a plain web address. Null when it can't be used.
 */
export function cleanAccountRef(ref: SyncAccountRef): SyncAccountRef | null {
  if (!isAccountId(ref.id)) return null
  const { server } = serviceOf(ref.service)
  const serverUrl =
    server.kind === 'fixed' ? server.origin : userServerUrlFor(ref.service, ref.serverUrl)
  if (serverUrl === null) return null
  return { id: ref.id, service: ref.service, serverUrl, username: ref.username.trim() }
}

/** A list from settings.json or the renderer, with the rows that aren't usable dropped. */
export function cleanAccountRefs(value: unknown): SyncAccountRef[] {
  return parseAccountRefs(value).flatMap((ref) => cleanAccountRef(ref) ?? [])
}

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
