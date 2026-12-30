// The reader's rules in SQLite: saving one and judging the stored articles again share a
// transaction, so a list never shows a rule half applied (spec/SPEC-rules.md).
import { and, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm'
import {
  MAX_RULES,
  PREVIEW_SAMPLES,
  compileRules,
  ruleMatcher,
  withoutFeeds,
  type Rule,
  type RulePreview,
  type RuleRow
} from '../../shared/rules'
import type { Db } from './index'
import { chunks, isShown } from './library'
import { readRules, writeRule } from './ruleRows'
import { articles, feeds, rules } from './schema'

type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>

/** All a rule reads of an article. */
const subjectColumns = {
  id: articles.id,
  feedId: articles.feedId,
  title: articles.title,
  summary: articles.summary,
  author: articles.author
}

export function listRules(db: Db): RuleRow[] {
  const hidden = new Map(
    db
      .select({ id: articles.hiddenBy, n: sql<number>`count(*)` })
      .from(articles)
      .innerJoin(feeds, eq(articles.feedId, feeds.id))
      .where(and(isNotNull(articles.hiddenBy), eq(articles.isFavourite, false), isShown))
      .groupBy(articles.hiddenBy)
      .all()
      .map((r) => [r.id, r.n])
  )
  return readRules(db).map((rule) => ({ rule, hidden: hidden.get(rule.id) ?? 0 }))
}

/** Sets `hidden_by` on every article by the rules as they are now, writing only what changes. */
function judgeAgain(tx: Tx): void {
  const { hiddenBy } = compileRules(readRules(tx))
  const changed = new Map<string | null, string[]>()
  for (const row of tx
    .select({ ...subjectColumns, hiddenBy: articles.hiddenBy })
    .from(articles)
    .all()) {
    const by = hiddenBy(row)
    if (by === row.hiddenBy) continue
    const ids = changed.get(by)
    if (ids) ids.push(row.id)
    else changed.set(by, [row.id])
  }
  for (const [by, ids] of changed)
    for (const part of chunks(ids))
      tx.update(articles).set({ hiddenBy: by }).where(inArray(articles.id, part)).run()
}

const hides = (rule: Rule | undefined): boolean => !!rule?.enabled && rule.action === 'hide'

export function saveRule(db: Db, rule: Rule): void {
  db.transaction((tx) => {
    const stored = readRules(tx)
    const before = stored.find((r) => r.id === rule.id)
    if (!before && stored.length >= MAX_RULES) throw new Error('Too many rules')
    // The editor may have been open while a feed went.
    const there = new Set(
      tx
        .select({ id: feeds.id })
        .from(feeds)
        .all()
        .map((f) => f.id)
    )
    const gone = new Set((rule.feedIds ?? []).filter((id) => !there.has(id)))
    const after = { ...withoutFeeds(rule, gone), createdAt: before?.createdAt ?? rule.createdAt }
    writeRule(tx, after)
    if (hides(before) || hides(after)) judgeAgain(tx)
  })
}

export function deleteRule(db: Db, id: string): void {
  db.transaction((tx) => {
    const before = readRules(tx).find((r) => r.id === id)
    tx.delete(rules).where(eq(rules.id, id)).run()
    if (hides(before)) judgeAgain(tx)
  })
}

export function previewRule(db: Db, rule: Rule, since: string): RulePreview {
  const matches = ruleMatcher(rule)
  const feedIds = rule.feedIds === null ? null : new Set(rule.feedIds)
  const preview: RulePreview = { matched: 0, total: 0, samples: [] }
  for (const row of db
    .select(subjectColumns)
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(and(gte(articles.publishedAt, new Date(since).toISOString()), isShown))
    .orderBy(desc(articles.publishedAt), desc(articles.id))
    .all()) {
    if (feedIds && !feedIds.has(row.feedId)) continue
    preview.total++
    if (!matches(row)) continue
    preview.matched++
    if (preview.samples.length < PREVIEW_SAMPLES)
      preview.samples.push({ id: row.id, feedId: row.feedId, title: row.title })
  }
  return preview
}
