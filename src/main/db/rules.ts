// The reader's rules in SQLite: saving one and judging the stored articles again share a
// transaction, so a list never shows a rule half applied (spec/SPEC-rules.md).
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm'
import {
  MAX_RULES,
  PREVIEW_SAMPLES,
  compileRules,
  ruleMatcher,
  withoutFeeds,
  type Rule,
  type RulePreview,
  type RuleRow,
  type RuleSubject
} from '../../shared/rules'
import type { Db } from './index'
import { chunks, isShown } from './library'
import { readRules, writeRule } from './ruleRows'
import { articles, feeds, hiddenArticles, rules } from './schema'

type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>

const rowid = sql<number>`${articles}.rowid`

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
      .select({ id: hiddenArticles.ruleId, n: sql<number>`count(*)` })
      .from(hiddenArticles)
      .innerJoin(articles, eq(rowid, hiddenArticles.articleRowid))
      .innerJoin(feeds, eq(articles.feedId, feeds.id))
      .where(and(eq(articles.isFavourite, false), isShown))
      .groupBy(hiddenArticles.ruleId)
      .all()
      .map((r) => [r.id, r.n])
  )
  return readRules(db).map((rule) => ({ rule, hidden: hidden.get(rule.id) ?? 0 }))
}

const hides = (rule: Rule | undefined): boolean => !!rule?.enabled && rule.action === 'hide'

/**
 * Brings `hidden_articles` in step after one rule was saved or deleted, writing only what changes. Every
 * other rule was already judged, so an article is judged on all of them only when this rule hid it
 * and may not any more; the rest need this one alone, and those an older rule hides not even that.
 */
function judgeAgain(tx: Tx, id: string): void {
  const stored = readRules(tx)
  const hiding = stored.filter(hides)
  const { hiddenBy } = compileRules(hiding)
  const place = new Map(hiding.map((r, i) => [r.id, i])) // oldest first, as `readRules` gives them
  const rule = stored.find((r) => r.id === id)
  const matches = rule && hides(rule) ? ruleMatcher(rule) : null
  const mine = place.get(id) ?? -1

  const judge = (article: RuleSubject, now: string | null): string | null => {
    if (now === null) return matches?.(article) ? id : null
    const at = place.get(now)
    if (now === id || at === undefined) return hiddenBy(article)
    return at > mine && matches?.(article) ? id : now
  }

  // Every article may be read, so rows come as plain values, without drizzle making an object of each.
  const rows = tx
    .select({
      rowid,
      feedId: articles.feedId,
      title: articles.title,
      summary: articles.summary,
      author: articles.author,
      ruleId: hiddenArticles.ruleId
    })
    .from(articles)
    .leftJoin(hiddenArticles, eq(hiddenArticles.articleRowid, rowid))
    // A rule that hides nothing now only lets go of what it hid.
    .where(matches ? undefined : eq(hiddenArticles.ruleId, id))
    .values() as [number, string, string, string, string | null, string | null][]

  const changed = new Map<string | null, number[]>()
  for (const [row, feedId, title, summary, author, now] of rows) {
    const by = judge({ feedId, title, summary, author }, now)
    if (by === now) continue
    const ids = changed.get(by)
    if (ids) ids.push(row)
    else changed.set(by, [row])
  }
  for (const [by, ids] of changed)
    for (const part of chunks(ids))
      if (by === null)
        tx.delete(hiddenArticles).where(inArray(hiddenArticles.articleRowid, part)).run()
      else
        tx.insert(hiddenArticles)
          .values(part.map((articleRowid) => ({ articleRowid, ruleId: by })))
          .onConflictDoUpdate({ target: hiddenArticles.articleRowid, set: { ruleId: by } })
          .run()
}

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
    if (hides(before) || hides(after)) judgeAgain(tx, rule.id)
  })
}

export function deleteRule(db: Db, id: string): void {
  db.transaction((tx) => {
    const before = readRules(tx).find((r) => r.id === id)
    tx.delete(rules).where(eq(rules.id, id)).run()
    if (hides(before)) judgeAgain(tx, id)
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
