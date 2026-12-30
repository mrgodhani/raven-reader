// @vitest-environment node
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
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

/** The first migrations only: by default those Raven 2.4.3 shipped, 0000 to 0005. */
const released = (count = 6): string => {
  const dir = mkdtempSync(join(tmpdir(), 'raven-mig-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'meta'))
  const journal = JSON.parse(readFileSync(join('drizzle', 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string }[]
  }
  journal.entries = journal.entries.slice(0, count)
  for (const { tag } of journal.entries)
    cpSync(join('drizzle', `${tag}.sql`), join(dir, `${tag}.sql`))
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal))
  return dir
}

describe('openDb', () => {
  it('creates the file with the library tables, indexes and search table', () => {
    const db = track(openDb(tempFile()))
    expect(names(db, 'table')).toEqual(
      expect.arrayContaining([
        'articles',
        'articles_fts',
        'feeds',
        'folders',
        'meta',
        'rules',
        'hidden_articles'
      ])
    )
    expect(names(db, 'index')).toEqual(
      expect.arrayContaining([
        'articles_recent',
        'articles_feed_recent',
        'articles_unread_recent',
        'articles_favourite_recent',
        'articles_unread_counts',
        'hidden_articles_rule',
        'feeds_url_local',
        'feeds_url_account'
      ])
    )
    expect(names(db, 'trigger')).toEqual(
      expect.arrayContaining([
        'articles_fts_insert',
        'articles_fts_delete',
        'articles_fts_update',
        'hidden_articles_delete'
      ])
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
      n: 10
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

describe('catch-up digest table (migration 0003)', () => {
  it('creates ai_digests with its columns, primary key and created_at index', () => {
    const db = track(openDb(tempFile()))
    const columns = db.$client.prepare('pragma table_info(ai_digests)').all() as {
      name: string
      type: string
      notnull: number
      dflt_value: string | null
      pk: number
    }[]
    expect(columns.map((c) => [c.name, c.type.toLowerCase(), c.notnull, c.pk])).toEqual([
      ['key', 'text', 1, 1],
      ['account_id', 'text', 1, 0],
      ['text', 'text', 1, 0],
      ['items_json', 'text', 1, 0],
      ['model', 'text', 1, 0],
      ['provider', 'text', 1, 0],
      ['language', 'text', 1, 0],
      ['sent', 'integer', 1, 0],
      ['total', 'integer', 1, 0],
      ['truncated', 'integer', 1, 0],
      ['created_at', 'text', 1, 0]
    ])
    expect(columns.find((c) => c.name === 'truncated')?.dflt_value).toBe('false')
    const indexed = db.$client.prepare("pragma index_info('ai_digests_created')").all() as {
      name: string
    }[]
    expect(indexed.map((i) => i.name)).toEqual(['created_at'])
  })

  it('migrates a database that is at 0002, keeping its articles untouched', () => {
    // Build the 0002 state from a copy of the migrations folder cut off after 0002.
    const dir = mkdtempSync(join(tmpdir(), 'raven-mig-'))
    dirs.push(dir)
    mkdirSync(join(dir, 'meta'))
    for (const f of ['0000_init.sql', '0001_articles_fts.sql', '0002_dear_maggott.sql'])
      cpSync(join('drizzle', f), join(dir, f))
    const journal = JSON.parse(readFileSync(join('drizzle', 'meta', '_journal.json'), 'utf8')) as {
      entries: unknown[]
    }
    journal.entries = journal.entries.slice(0, 3)
    writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal))

    const file = tempFile()
    const old = openDb(file, { migrationsFolder: dir })
    expect(names(old, 'table')).not.toContain('ai_digests')
    old.$client.exec(`insert into feeds (id,title,url,site_url,color,kind,status)
            values ('f','F','https://f/x','https://f','#000','article','ok');
            insert into articles (id,feed_id,title,url,published_at,summary,content_html,reading_minutes)
            values ('a','f','Kept','https://f/a','2026-01-01T00:00:00.000Z','s','<p>x</p>',1)`)
    closeDb(old)

    const db = track(openDb(file))
    expect(names(db, 'table')).toContain('ai_digests')
    expect(db.$client.prepare('select id, title from articles').all()).toEqual([
      { id: 'a', title: 'Kept' }
    ])
    expect(db.$client.prepare('select count(*) as n from ai_digests').get()).toEqual({ n: 0 })
  })
})

describe('sync tables (migration 0004)', () => {
  type Col = { name: string; type: string; notnull: number; dflt_value: string | null; pk: number }
  const cols = (db: Db, table: string): [string, string, number, string | null, number][] =>
    (db.$client.prepare(`pragma table_info(${table})`).all() as Col[]).map((c) => [
      c.name,
      c.type.toLowerCase(),
      c.notnull,
      c.dflt_value,
      c.pk
    ])

  it('creates sync_state keyed by account_id', () => {
    const db = track(openDb(tempFile()))
    expect(cols(db, 'sync_state')).toEqual([
      ['account_id', 'text', 1, null, 1],
      ['cursor', 'text', 0, null, 0],
      ['state_token', 'text', 0, null, 0],
      ['validators_json', 'text', 1, "'{}'", 0],
      ['last_sync_at', 'text', 0, null, 0],
      ['last_error', 'text', 0, null, 0],
      ['retry_after', 'text', 0, null, 0],
      ['list_json', 'text', 0, null, 0],
      ['refetch_json', 'text', 0, null, 0],
      ['check_json', 'text', 0, null, 0]
    ])
  })

  it('creates sync_outbox with a composite key, an account index and no foreign keys', () => {
    const db = track(openDb(tempFile()))
    expect(cols(db, 'sync_outbox')).toEqual([
      ['account_id', 'text', 1, null, 1],
      ['article_id', 'text', 1, null, 2],
      ['field', 'text', 1, null, 3],
      ['value', 'integer', 1, null, 0],
      ['queued_at', 'text', 1, null, 0]
    ])
    expect(db.$client.prepare('pragma foreign_key_list(sync_outbox)').all()).toEqual([])
    const indexed = db.$client.prepare("pragma index_info('sync_outbox_account')").all() as {
      name: string
    }[]
    expect(indexed.map((i) => i.name)).toEqual(['account_id'])
  })

  it('migrates a database that is at 0003, keeping its articles untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'raven-mig-'))
    dirs.push(dir)
    mkdirSync(join(dir, 'meta'))
    const journal = JSON.parse(readFileSync(join('drizzle', 'meta', '_journal.json'), 'utf8')) as {
      entries: { tag: string }[]
    }
    journal.entries = journal.entries.slice(0, 4)
    for (const e of journal.entries)
      cpSync(join('drizzle', `${e.tag}.sql`), join(dir, `${e.tag}.sql`))
    writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal))

    const file = tempFile()
    const old = openDb(file, { migrationsFolder: dir })
    expect(names(old, 'table')).not.toContain('sync_state')
    old.$client.exec(`insert into feeds (id,title,url,site_url,color,kind,status)
            values ('f','F','https://f/x','https://f','#000','article','ok');
            insert into articles (id,feed_id,title,url,published_at,summary,content_html,reading_minutes)
            values ('a','f','Kept','https://f/a','2026-01-01T00:00:00.000Z','s','<p>x</p>',1)`)
    closeDb(old)

    const db = track(openDb(file))
    expect(names(db, 'table')).toEqual(expect.arrayContaining(['sync_state', 'sync_outbox']))
    expect(db.$client.prepare('select id, title from articles').all()).toEqual([
      { id: 'a', title: 'Kept' }
    ])
    expect(db.$client.prepare('select count(*) as n from sync_outbox').get()).toEqual({ n: 0 })
  })
})

describe('waiting feed and folder changes (migration 0006)', () => {
  it('keeps one row per change for each account, in order, with no foreign keys', () => {
    const db = track(openDb(tempFile()))
    const c = db.$client
    const add = c.prepare(
      'insert into sync_edits (account_id, id, position, edit_json) values (?, ?, ?, ?)'
    )
    add.run('feedbin-1', 'e1', 0, '{}')
    add.run('feedbin-2', 'e1', 0, '{}') // another account may use the same id
    expect(() => add.run('feedbin-1', 'e1', 1, '{}')).toThrow(/unique/i)
    expect(() => add.run('feedbin-1', 'e2', null, '{}')).toThrow(/not null/i)
    expect(c.prepare('pragma foreign_key_list(sync_edits)').all()).toEqual([])
  })

  it('keeps what rules hid when it moves to its own table', () => {
    const file = tempFile()
    const old = openDb(file, { migrationsFolder: released(9) })
    old.$client.exec(`
      insert into feeds (id,title,url,site_url,color,kind,status) values
        ('l','Local','https://f/x','https://f','#000','article','ok');
      insert into articles
        (id,feed_id,title,url,published_at,summary,content_html,reading_minutes,hidden_by) values
        ('a','l','A','https://f/a','2026-01-01T00:00:00.000Z','s','<p>x</p>',1,null),
        ('b','l','B','https://f/b','2026-01-02T00:00:00.000Z','s','<p>y</p>',2,'r')`)
    closeDb(old)
    const db = track(openDb(file))
    const hidden = db.$client.prepare(
      'select a.id, h.rule_id from hidden_articles h join articles a on a.rowid = h.article_rowid'
    )
    expect(hidden.all()).toEqual([{ id: 'b', rule_id: 'r' }])
    db.$client.exec("delete from feeds where id = 'l'")
    expect(db.$client.prepare('select * from hidden_articles').all()).toEqual([])
  })

  it('opens a 2.4.3 library with every row kept, no stored list and nothing hidden', () => {
    const file = tempFile()
    const old = openDb(file, { migrationsFolder: released() })
    old.$client.exec(`
      insert into folders (id, name, account_id) values ('d', 'News', null), ('sd', 'News', 'feedbin-1');
      insert into feeds (id,title,url,site_url,folder_id,color,kind,status,account_id,etag) values
        ('l','Local','https://f/x','https://f','d','#000','article','ok',null,'"tag"'),
        ('s','Synced','https://f/x','https://f','sd','#000','podcast','paused','feedbin-1',null);
      insert into articles
        (id,feed_id,title,url,published_at,summary,content_html,reading_minutes,is_read,is_favourite) values
        ('a','l','Café','https://f/a','2026-01-01T00:00:00.000Z','s','<p>x</p>',1,1,0),
        ('b','s','Synced one','https://f/b','2026-01-02T00:00:00.000Z','s','<p>y</p>',2,0,1);
      insert into sync_state (account_id, cursor, state_token, validators_json, last_sync_at)
        values ('feedbin-1', 'c', 't', '{"feeds":"v"}', '2026-01-02T00:00:00.000Z');
      insert into sync_outbox values ('feedbin-1', 'b', 'favourite', 1, '2026-01-02T00:00:00.000Z');
      insert into meta (key, value) values ('k', 'v')`)
    const tables = ['folders', 'feeds', 'articles', 'sync_state', 'sync_outbox', 'meta']
    const rows = (db: Db): Record<string, unknown[]> =>
      Object.fromEntries(
        tables.map((t) => [t, db.$client.prepare(`select * from ${t} order by 1`).all()])
      )
    const before = rows(old)
    closeDb(old)

    const db = track(openDb(file))
    const adding = (extra: object) => (row: unknown) => ({ ...(row as object), ...extra })
    expect(rows(db)).toEqual({
      ...before,
      // Migration 0008 added a column that 0009 leaves unused.
      articles: before.articles.map(adding({ hidden_by: null })),
      // Migration 0007 forgets the validators.
      feeds: before.feeds.map(adding({ hidden: 0, etag: null, last_modified: null })),
      sync_state: before.sync_state.map(
        adding({ list_json: null, refetch_json: null, check_json: null })
      )
    })
    expect(db.$client.prepare('select count(*) as n from sync_edits').get()).toEqual({ n: 0 })
    expect(db.$client.prepare('select count(*) as n from hidden_articles').get()).toEqual({ n: 0 })
    const found = db.$client.prepare(
      'select count(*) as n from articles_fts where articles_fts match ?'
    )
    expect(found.get('"cafe"')).toEqual({ n: 1 })
    expect(db.$client.pragma('foreign_key_check')).toEqual([])
    expect(db.$client.pragma('integrity_check', { simple: true })).toBe('ok')
  })
})

describe('feeds checked by the versions that held articles back (migration 0007)', () => {
  it('forgets every feed’s validators once, so the next check downloads the whole feed', () => {
    const file = tempFile()
    const old = openDb(file, { migrationsFolder: released() })
    old.$client.exec(`
      insert into feeds (id,title,url,site_url,color,kind,status,etag,last_modified,last_checked_at) values
        ('e','Etag','https://e/x','https://e','#000','article','ok','"v1"',null,'2026-12-01T00:00:00.000Z'),
        ('m','Modified','https://m/x','https://m','#000','article','ok',null,'Tue, 01 Dec 2026 00:00:00 GMT',null)`)
    closeDb(old)

    const read = (db: Db): unknown[] =>
      db.$client
        .prepare('select id, etag, last_modified, last_checked_at from feeds order by id')
        .all()
    const db = openDb(file)
    expect(read(db)).toEqual([
      { id: 'e', etag: null, last_modified: null, last_checked_at: '2026-12-01T00:00:00.000Z' },
      { id: 'm', etag: null, last_modified: null, last_checked_at: null }
    ])
    // Validators saved after the upgrade are good, and stay.
    db.$client.exec(`update feeds set etag = '"v2"' where id = 'e'`)
    closeDb(db)
    expect(read(track(openDb(file)))[0]).toMatchObject({ etag: '"v2"' })
  })
})
