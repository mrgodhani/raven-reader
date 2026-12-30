// Reading and writing the `rules` table, and what losing a feed does to it. It needs only the
// schema, so the feed writes (library.ts) and the article writes (articles.ts) can both use it.
import { asc, eq } from 'drizzle-orm'
import { parseRule, withoutFeeds, type Rule } from '../../shared/rules'
import type { Db } from './index'
import { hiddenArticles, rules } from './schema'

/** Any database or open transaction. */
type Tx = Pick<Db, 'select' | 'insert' | 'update'>

const json = (text: string | null): unknown => {
  try {
    return text === null ? null : JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Every rule, oldest first. A row that can't be read is left alone and matches nothing. */
export function readRules(db: Pick<Db, 'select'>): Rule[] {
  return db
    .select()
    .from(rules)
    .orderBy(asc(rules.createdAt), asc(rules.id))
    .all()
    .flatMap(({ conditionsJson, feedIdsJson, ...row }) => {
      const rule = parseRule({
        ...row,
        conditions: json(conditionsJson),
        feedIds: json(feedIdsJson)
      })
      return rule ? [rule] : []
    })
}

export function writeRule(tx: Tx, rule: Rule): void {
  const { conditions, feedIds, ...rest } = rule
  const row = {
    ...rest,
    conditionsJson: JSON.stringify(conditions),
    feedIdsJson: feedIds === null ? null : JSON.stringify(feedIds)
  }
  tx.insert(rules).values(row).onConflictDoUpdate({ target: rules.id, set: row }).run()
}

/** Records the rule that hides an article just inserted, if one does, by the insert's rowid. */
export function hideArrival(
  tx: Pick<Tx, 'insert'>,
  rowid: number | bigint,
  ruleId: string | null
): void {
  if (ruleId !== null)
    tx.insert(hiddenArticles)
      .values({ articleRowid: Number(rowid), ruleId })
      .run()
}

/**
 * Takes deleted feeds out of the rules that name them, in the caller's transaction. Nothing needs
 * judging again: a rule loses only articles that went with their feed.
 */
export function dropFeedsFromRules(tx: Tx, feedIds: readonly string[]): void {
  if (feedIds.length === 0) return
  const gone = new Set(feedIds)
  for (const rule of readRules(tx)) {
    const left = withoutFeeds(rule, gone)
    if (left === rule) continue
    tx.update(rules)
      .set({ enabled: left.enabled, feedIdsJson: JSON.stringify(left.feedIds) })
      .where(eq(rules.id, rule.id))
      .run()
  }
}
