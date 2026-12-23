// Two hands write a Local feed: the reader edits it, and a check records what it found. Each may
// hold an older copy of the other's fields, so which hand owns a field is stated once, here.
import type { Feed } from './types'

/**
 * What a check finds out. Everything else on a feed is the reader's. The stored validators (etag,
 * last-modified) are a check's too, but never leave the library, so they aren't part of a `Feed`.
 */
export const CHECK_OWNED = [
  'status',
  'kind',
  'siteUrl',
  'iconUrl',
  'lastError',
  'lastCheckedAt'
] as const satisfies readonly (keyof Feed)[]

type CheckOwned = Pick<Feed, (typeof CHECK_OWNED)[number]>

/** One feed from two copies: the reader's fields from `edited`, a check's from `checked`. */
export function mergeFeed({ edited, checked }: { edited: Feed; checked: Feed }): Feed {
  const merged: Omit<Feed, keyof CheckOwned> & Partial<CheckOwned> = { ...edited }
  for (const field of CHECK_OWNED) delete merged[field]
  // A cleared field (an error since fixed) stays absent rather than becoming an undefined key.
  const found = Object.fromEntries(
    CHECK_OWNED.filter((field) => checked[field] !== undefined).map((f) => [f, checked[f]])
  ) as unknown as CheckOwned
  return { ...merged, ...found }
}
