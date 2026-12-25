// @vitest-environment node
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import type { SummaryRecord } from '../../shared/ai/summary'
import { contractFixture } from '../../shared/backendContract'
import { closeDb, openDb, type Db } from './index'
import { articleForSummary, saveSummary, summaryFor } from './summary'
import { aiSummaries, feeds } from './schema'
import { repoFor } from './testing'

function record(over: Partial<SummaryRecord> = {}): SummaryRecord {
  return {
    articleId: 'f1:rust',
    output: '- one\n- two',
    text: 'feed',
    trimmed: false,
    truncated: false,
    provider: 'anthropic',
    model: 'm-1',
    language: 'article',
    createdAt: '2026-11-30T10:00:00.000Z',
    ...over
  }
}

describe('articleForSummary', () => {
  it('has nothing for an article of a feed waiting to be unsubscribed', () => {
    const { db } = repoFor(contractFixture())
    expect(articleForSummary(db, 's1:synced')).not.toBeNull()
    db.update(feeds).set({ hidden: true }).where(eq(feeds.id, 's1')).run()
    expect(articleForSummary(db, 's1:synced')).toBeNull()
  })

  it('returns both HTML columns, the feed title and whether it has media', () => {
    const { db } = repoFor(contractFixture())
    expect(articleForSummary(db, 'f1:old')).toMatchObject({
      title: 'Unread oldie',
      feedTitle: 'Alpha Blog',
      hasMedia: false
    })
    const old = articleForSummary(db, 'f1:old')
    expect(old?.contentHtml).toEqual(expect.any(String))
    expect(old?.fullContentHtml).toContain('word word')
    expect(articleForSummary(db, 'f1:rust')?.fullContentHtml).toBeNull()
    expect(articleForSummary(db, 'f2:ep12')).toMatchObject({
      feedTitle: 'Beta Cast',
      hasMedia: true
    })
  })

  it('is null for an unknown id', () => {
    const { db } = repoFor(contractFixture())
    expect(articleForSummary(db, 'nope')).toBeNull()
  })
})

describe('saveSummary and summaryFor', () => {
  it('reads back what was saved', () => {
    const { db } = repoFor(contractFixture())
    expect(summaryFor(db, 'f1:rust')).toBeNull()
    const r = record({ text: 'full', trimmed: true, truncated: true, language: 'de' })
    saveSummary(db, r)
    expect(summaryFor(db, 'f1:rust')).toEqual(r)
  })

  it('replaces the earlier summary of the same article', () => {
    const { db } = repoFor(contractFixture())
    saveSummary(db, record())
    saveSummary(db, record({ output: 'new', model: 'm-2', createdAt: '2026-12-01T00:00:00.000Z' }))
    expect(db.select().from(aiSummaries).all()).toHaveLength(1)
    expect(summaryFor(db, 'f1:rust')).toMatchObject({ output: 'new', model: 'm-2' })
  })

  it('reads a damaged row as null instead of throwing', () => {
    const { db } = repoFor(contractFixture())
    for (const [column, bad] of [
      ['source', 'both'],
      ['provider', 'nope'],
      ['language', 'xx-nope']
    ]) {
      saveSummary(db, record())
      db.$client
        .prepare(`update ai_summaries set ${column} = ? where article_id = ?`)
        .run(bad, 'f1:rust')
      expect(summaryFor(db, 'f1:rust')).toBeNull()
    }
  })
})

describe('removal', () => {
  it('goes with its article', () => {
    const { db } = repoFor(contractFixture())
    saveSummary(db, record())
    saveSummary(db, record({ articleId: 'f1:cafe' }))
    db.$client.prepare('delete from articles where id = ?').run('f1:rust')
    expect(summaryFor(db, 'f1:rust')).toBeNull()
    expect(summaryFor(db, 'f1:cafe')).not.toBeNull()
  })

  it('goes with its feed', async () => {
    const { db, repo } = repoFor(contractFixture())
    saveSummary(db, record())
    saveSummary(db, record({ articleId: 'f3:news' }))
    await repo.applyMetaChange({
      upsertFolders: [],
      deleteFolderIds: [],
      upsertFeeds: [],
      deleteFeedIds: ['f1']
    })
    expect(summaryFor(db, 'f1:rust')).toBeNull()
    expect(summaryFor(db, 'f3:news')).not.toBeNull()
  })

  it('goes with a removed account’s articles, and leaves Local’s', async () => {
    const { db, repo } = repoFor(contractFixture())
    saveSummary(db, record({ articleId: 's1:synced' }))
    saveSummary(db, record())
    await repo.removeAccountData('acct1')
    expect(summaryFor(db, 's1:synced')).toBeNull()
    expect(summaryFor(db, 'f1:rust')).not.toBeNull()
  })
})

describe('migration 0005', () => {
  const dirs: string[] = []
  const open: Db[] = []
  afterEach(() => {
    for (const db of open.splice(0)) if (db.$client.open) closeDb(db)
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })
  const tmp = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'raven-sum-'))
    dirs.push(dir)
    return dir
  }

  it('creates ai_summaries on a fresh database', () => {
    const db = openDb(join(tmp(), 'raven.db'))
    open.push(db)
    const columns = db.$client.prepare('pragma table_info(ai_summaries)').all() as {
      name: string
      type: string
      notnull: number
      pk: number
    }[]
    expect(columns.map((c) => [c.name, c.type.toLowerCase(), c.notnull, c.pk])).toEqual([
      ['article_id', 'text', 1, 1],
      ['text', 'text', 1, 0],
      ['source', 'text', 1, 0],
      ['trimmed', 'integer', 1, 0],
      ['truncated', 'integer', 1, 0],
      ['model', 'text', 1, 0],
      ['provider', 'text', 1, 0],
      ['language', 'text', 1, 0],
      ['created_at', 'text', 1, 0]
    ])
  })

  it('migrates a database that is at 0004, keeping its articles untouched', () => {
    const dir = tmp()
    mkdirSync(join(dir, 'migrations', 'meta'), { recursive: true })
    const folder = join(dir, 'migrations')
    const journal = JSON.parse(readFileSync(join('drizzle', 'meta', '_journal.json'), 'utf8')) as {
      entries: { tag: string }[]
    }
    journal.entries = journal.entries.slice(0, 5)
    for (const e of journal.entries)
      cpSync(join('drizzle', `${e.tag}.sql`), join(folder, `${e.tag}.sql`))
    writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))

    const file = join(dir, 'raven.db')
    const old = openDb(file, { migrationsFolder: folder })
    expect(
      old.$client.prepare("select name from sqlite_master where name = 'ai_summaries'").all()
    ).toEqual([])
    old.$client.exec(`insert into feeds (id,title,url,site_url,color,kind,status)
            values ('f','F','https://f/x','https://f','#000','article','ok');
            insert into articles (id,feed_id,title,url,published_at,summary,content_html,reading_minutes)
            values ('a','f','Kept','https://f/a','2026-01-01T00:00:00.000Z','s','<p>x</p>',1)`)
    closeDb(old)

    const db = openDb(file)
    open.push(db)
    expect(db.$client.prepare('select id, title from articles').all()).toEqual([
      { id: 'a', title: 'Kept' }
    ])
    expect(db.$client.prepare('select count(*) as n from ai_summaries').get()).toEqual({ n: 0 })
  })
})
