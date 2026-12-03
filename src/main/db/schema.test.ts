// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDb, openDb, type Db } from './index'

const dirs: string[] = []
const open: Db[] = []
afterEach(() => {
  for (const db of open.splice(0)) if (db.$client.open) closeDb(db)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tempFile = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'raven-db-'))
  dirs.push(dir)
  return join(dir, 'raven.db')
}
const track = (db: Db): Db => {
  open.push(db)
  return db
}
const names = (db: Db, type: string): string[] =>
  (
    db.$client.prepare('select name from sqlite_master where type = ? order by name').all(type) as {
      name: string
    }[]
  ).map((r) => r.name)

describe('openDb', () => {
  it('creates the file with the library tables, indexes and search table', () => {
    const db = track(openDb(tempFile()))
    expect(names(db, 'table')).toEqual(
      expect.arrayContaining(['articles', 'articles_fts', 'feeds', 'folders', 'meta'])
    )
    expect(names(db, 'index')).toEqual(
      expect.arrayContaining([
        'articles_recent',
        'articles_feed_recent',
        'articles_unread_recent',
        'articles_favourite_recent',
        'feeds_url_local',
        'feeds_url_account'
      ])
    )
    expect(names(db, 'trigger')).toEqual(
      expect.arrayContaining(['articles_fts_insert', 'articles_fts_delete', 'articles_fts_update'])
    )
  })

  it('turns on WAL and foreign keys', () => {
    const db = track(openDb(tempFile()))
    expect(db.$client.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('applies migrations once: reopening keeps data and changes nothing', () => {
    const file = tempFile()
    const first = openDb(file)
    first.$client.prepare("insert into folders (id, name) values ('a', 'A')").run()
    closeDb(first)
    const second = track(openDb(file))
    expect(second.$client.prepare('select count(*) as n from folders').get()).toEqual({ n: 1 })
    expect(second.$client.prepare('select count(*) as n from __drizzle_migrations').get()).toEqual({
      n: 3
    })
  })

  it('keeps the search index in step with inserts, edits and deletes', () => {
    const db = track(openDb(tempFile()))
    const c = db.$client
    c.exec(`insert into feeds (id,title,url,site_url,color,kind,status)
            values ('f','F','https://f/x','https://f','#000','article','ok');
            insert into articles (id,feed_id,title,url,published_at,summary,content_html,reading_minutes)
            values ('a','f','Café culture','https://f/a','2026-01-01T00:00:00.000Z','about tea','<p>x</p>',1)`)
    const hit = (q: string): number =>
      (
        c
          .prepare('select count(*) as n from articles_fts where articles_fts match ?')
          .get(`"${q}"`) as {
          n: number
        }
      ).n
    expect(hit('cafe')).toBe(1)
    c.prepare("update articles set title = 'Quiet week' where id = 'a'").run()
    expect(hit('cafe')).toBe(0)
    expect(hit('quiet')).toBe(1)
    c.prepare("delete from feeds where id = 'f'").run() // cascades to the article
    expect(hit('quiet')).toBe(0)
  })

  it('does not index article bodies', () => {
    const db = track(openDb(tempFile()))
    const c = db.$client
    c.exec(`insert into feeds (id,title,url,site_url,color,kind,status)
            values ('f','F','https://f/x','https://f','#000','article','ok');
            insert into articles (id,feed_id,title,url,published_at,summary,content_html,reading_minutes)
            values ('a','f','T','https://f/a','2026-01-01T00:00:00.000Z','s','<p>zebrafish</p>',1)`)
    expect(
      c.prepare('select count(*) as n from articles_fts where articles_fts match \'"zebra"\'').get()
    ).toEqual({ n: 0 })
  })

  it('does not leave the file open when it is not a database', () => {
    const file = tempFile()
    writeFileSync(file, 'this is not a database'.repeat(50))
    expect(() => openDb(file)).toThrow()
  })
})

describe('feed check columns (migration 0002)', () => {
  it('adds etag, last_modified and last_checked_at, empty for feeds that already exist', () => {
    const file = tempFile()
    const db = track(openDb(file))
    const columns = (
      db.$client.prepare('pragma table_info(feeds)').all() as { name: string }[]
    ).map((c) => c.name)
    expect(columns).toEqual(expect.arrayContaining(['etag', 'last_modified', 'last_checked_at']))
    db.$client
      .prepare(
        "insert into feeds (id, title, url, site_url, color, kind, status) values ('f', 'F', 'https://a.test/feed', 'https://a.test', '#000', 'article', 'ok')"
      )
      .run()
    const row = db.$client.prepare('select etag, last_modified, last_checked_at from feeds').get()
    expect(row).toEqual({ etag: null, last_modified: null, last_checked_at: null })
  })
})
