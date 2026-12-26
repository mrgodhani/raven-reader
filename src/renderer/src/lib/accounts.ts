// Accounts, Reeder-style: the library on this computer is the Local account, and each sync
// account (Miniflux, FreshRSS, Feedbin) keeps its own feeds and folders beside it.
import { msg, type Message, type Translate } from '@shared/i18n/translate'
import { SERVICES } from '@shared/sync/services'
import type { LibraryMeta, LibraryState, SyncAccount, SyncService } from '@shared/types'

export const LOCAL_ACCOUNT = 'local'

export const SERVICE_NAMES = Object.fromEntries(
  Object.values(SERVICES).map((s) => [s.id, s.name])
) as Record<SyncService, string>

export type AccountEntry =
  | { id: typeof LOCAL_ACCOUNT; kind: 'local'; name: string }
  | { id: string; kind: 'sync'; name: string; account: SyncAccount }

/** Feeds and folders saved before accounts existed carry no account, and they are Local's. */
export const accountOf = (item: { accountId?: string }): string => item.accountId ?? LOCAL_ACCOUNT

export function accountName(account: SyncAccount): string {
  return account.name?.trim() || SERVICE_NAMES[account.service]
}

/** Local always comes first and always exists; sync accounts follow in the order added. */
export function listAccounts(accounts: SyncAccount[]): AccountEntry[] {
  return [
    { id: LOCAL_ACCOUNT, kind: 'local', name: 'Local' },
    ...accounts.map((account) => ({
      id: account.id,
      kind: 'sync' as const,
      name: accountName(account),
      account
    }))
  ]
}

/** Text that is either already final (data: a service or account name, a host) or a message to translate. */
export type AccountText = string | Message

/** Renders an `AccountText` with the translator; data passes through untouched. */
export function localize(t: Translate, text: AccountText): string {
  return typeof text === 'string' ? text : t(text)
}

/**
 * What an account is called on screen. The Local account's name is interface copy and is
 * translated; a sync account's name is the reader's own or the service's product name.
 */
export function accountLabel(entry: AccountEntry): AccountText {
  return entry.kind === 'local' ? msg('shell.accounts.local') : entry.name
}

/** The second line under an account's name, the same in the switcher, lists and Settings. */
export function accountSubtitleMessage(entry: AccountEntry): AccountText {
  if (entry.kind === 'local') return msg('shell.accounts.onThisComputer')
  const host = accountHost(entry.account)
  return entry.account.username ? `${entry.account.username} · ${host}` : host
}

/**
 * A name for a new account when the reader gives none and another account already shows the
 * service's name: "Miniflux 2", "Miniflux 3"… so no two accounts look alike.
 */
export function defaultAccountName(
  existing: SyncAccount[],
  service: SyncService
): string | undefined {
  const base = SERVICE_NAMES[service]
  const taken = new Set(existing.map((a) => accountName(a)))
  if (!taken.has(base)) return undefined
  let n = 2
  while (taken.has(`${base} ${n}`)) n++
  return `${base} ${n}`
}

/** Where the account lives, as the reader would recognise it. */
export function accountHost(account: SyncAccount): string {
  // A fixed service shows its public site: the API origin without its leading `api.`.
  const { server } = SERVICES[account.service]
  if (server.kind === 'fixed') return new URL(server.origin).hostname.replace(/^api\./, '')
  try {
    return new URL(account.serverUrl).hostname
  } catch {
    return account.serverUrl
  }
}

/** One account's folders and feeds, without the feeds whose unsubscribe waits to be sent. */
export function scopeLibrary(lib: LibraryMeta, accountId: string): LibraryMeta {
  return {
    ...lib,
    folders: lib.folders.filter((f) => accountOf(f) === accountId),
    feeds: lib.feeds.filter((f) => accountOf(f) === accountId && !f.hidden)
  }
}

/** The folders and feeds without a sync account's. Local is never removed. */
export function withoutAccount(lib: LibraryMeta, accountId: string): LibraryMeta {
  if (accountId === LOCAL_ACCOUNT) return lib
  return {
    ...lib,
    folders: lib.folders.filter((f) => accountOf(f) !== accountId),
    feeds: lib.feeds.filter((f) => accountOf(f) !== accountId)
  }
}

/** Forgets a sync account's copy of a whole library, articles and reading state included (in-memory backend). */
export function removeAccountData(lib: LibraryState, accountId: string): LibraryState {
  if (accountId === LOCAL_ACCOUNT) return lib
  const gone = new Set(lib.feeds.filter((f) => accountOf(f) === accountId).map((f) => f.id))
  const articles = lib.articles.filter((a) => !gone.has(a.feedId))
  const keep = new Set(articles.map((a) => a.id))
  return {
    ...lib,
    folders: lib.folders.filter((f) => accountOf(f) !== accountId),
    feeds: lib.feeds.filter((f) => !gone.has(f.id)),
    articles,
    states: Object.fromEntries(Object.entries(lib.states).filter(([id]) => keep.has(id)))
  }
}
