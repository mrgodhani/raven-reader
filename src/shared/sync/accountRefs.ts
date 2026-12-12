// The sync accounts as main cleans them, declared once and kept out of the renderer: the renderer
// never drops or rewrites an account, so it must not import these rules (sync.arch.test.ts). Pure,
// so it holds no Node or Electron imports.
import type { MirroredSlice } from '../settingsMirror'
import { isSafeExternalUrl } from '../url'
import { normaliseServerUrl } from './serverUrl'
import { serviceOf } from './services'
import { parseAccountRefs, type SyncAccountRef } from './types'

/** The most accounts main accepts from the renderer in one call. */
export const MAX_ACCOUNTS = 1000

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

/**
 * The accounts as a settings slice. `parse` refuses a broken call instead of repairing it: a call
 * that isn't a list, or is absurdly long, must not be read as "no accounts", which would stop every
 * account syncing. A list that is fine keeps its good rows and drops the rest.
 */
export const accountsSlice: MirroredSlice<SyncAccountRef[], 'accounts'> = {
  key: 'accounts',
  defaults: () => [],
  repair: cleanAccountRefs,
  parse(value) {
    if (!Array.isArray(value) || value.length > MAX_ACCOUNTS) throw new Error('Invalid accounts')
    return cleanAccountRefs(value)
  }
}
