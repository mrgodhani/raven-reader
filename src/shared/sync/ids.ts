// Local ids for synced items: `${accountId}:${kind}:${escaped remote id}`.
// `%` and `:` are percent-escaped in the remote part, so the id splits on ':' unambiguously.

const ACCOUNT_ID = /^[a-z]+-[a-z0-9]+$/

const esc = (s: string): string => s.replace(/%/g, '%25').replace(/:/g, '%3A')

/** Strict inverse of `esc`: null when a `%` is not part of `%25` or `%3A`. */
function unesc(s: string): string | null {
  if (/%(?!25|3A)/.test(s)) return null
  return s.replace(/%3A/g, ':').replace(/%25/g, '%')
}

export function localFeedId(accountId: string, remoteFeedId: string): string {
  return `${accountId}:f:${esc(remoteFeedId)}`
}

export function localArticleId(accountId: string, remoteEntryId: string): string {
  return `${accountId}:a:${esc(remoteEntryId)}`
}

export function localFolderId(accountId: string, name: string): string {
  return `${accountId}:d:${esc(name)}`
}

/**
 * Reads a synced id back. Null for Local ids (a Local article id is `${feedId}:${hash}`, two
 * segments) and for anything malformed: exactly three segments, an account id shaped
 * `<service>-<base36>`, kind `f`, `a` or `d`, a non-empty, validly escaped remote part.
 */
export function remoteIdOf(
  localId: string
): { accountId: string; kind: 'f' | 'a' | 'd'; remoteId: string } | null {
  const parts = localId.split(':')
  if (parts.length !== 3) return null
  const [accountId, kind, rest] = parts
  if (!ACCOUNT_ID.test(accountId)) return null
  if (kind !== 'f' && kind !== 'a' && kind !== 'd') return null
  if (rest === '') return null
  const remoteId = unesc(rest)
  if (remoteId === null) return null
  return { accountId, kind, remoteId }
}
