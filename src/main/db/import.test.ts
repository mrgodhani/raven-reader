// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { contractFixture } from '../../shared/backendContract'
import type { ParsedItem } from '../../shared/types'
import { repoFor } from './testing'

const item = (guid: string, publishedAt: string, over: Partial<ParsedItem> = {}): ParsedItem => ({
  guid,
  title: `Item ${guid}`,
  url: `https://f1.example/${guid}`,
  publishedAt,
  summary: 'sum',
  contentHtml: '<p>x</p>',
  ...over
})
const stored = (db: ReturnType<typeof repoFor>['db'], id: string) =>
  db.$client.prepare('select * from articles where id = ?').get(id) as Record<string, unknown>
const NOW = '2026-11-29T12:00:00.000Z'

describe('importing articles', () => {
  it('stores dates as UTC ISO strings, whatever zone the feed used', async () => {
    const { db, repo } = repoFor(contractFixture())
    await repo.importItems('f1', [item('a', 'Sun, 29 Nov 2026 10:00:00 +0200')], NOW)
    const [id] = (
      db.$client.prepare("select id from articles where title = 'Item a'").all() as { id: string }[]
    ).map((r) => r.id)
    expect(stored(db, id).published_at).toBe('2026-11-29T08:00:00.000Z')
  })

  it('gives an item with no usable date the time of the check', async () => {
    const { db, repo } = repoFor(contractFixture())
    await repo.importItems('f1', [item('nodate', 'not a date')], NOW)
    const row = db.$client
      .prepare("select published_at from articles where title = 'Item nodate'")
      .get() as { published_at: string }
    expect(row.published_at).toBe(NOW)
  })

  it('stores reading time, media and the optional fields', async () => {
    const { db, repo } = repoFor(contractFixture())
    const media = {
      kind: 'audio' as const,
      src: 'https://f1.example/a.mp3',
      type: 'audio/mpeg',
      durationSec: 5
    }
    await repo.importItems(
      'f1',
      [item('m', NOW, { media, author: 'Ada', contentHtml: `<p>${'w '.repeat(500)}</p>` })],
      NOW
    )
    const row = db.$client.prepare("select * from articles where title = 'Item m'").get() as Record<
      string,
      unknown
    >
    expect(row.reading_minutes).toBe(3)
    expect(JSON.parse(row.media as string)).toEqual(media)
    expect(row.author).toBe('Ada')
    expect(row.is_read).toBe(0)
  })

  it('is idempotent: importing the same items twice adds them once', async () => {
    const { repo } = repoFor(contractFixture())
    const items = [item('x', NOW), item('y', NOW)]
    expect(await repo.importItems('f1', items, NOW)).toBe(2)
    expect(await repo.importItems('f1', items, NOW)).toBe(0)
  })

  it('records a failed check, its error stored as a code, without touching articles', async () => {
    const { db, repo } = repoFor(contractFixture())
    const before = db.$client.prepare('select count(*) as n from articles').get()
    const out = await repo.applyFeedCheck(
      {
        feedId: 'f1',
        ok: false,
        url: 'https://f1.example/feed.xml',
        error: { code: 'http', status: 500 }
      },
      NOW
    )
    expect(out.added).toBe(0)
    expect(out.feed).toMatchObject({ status: 'error', lastError: 'http:500' })
    expect(db.$client.prepare('select count(*) as n from articles').get()).toEqual(before)
    expect(
      db.$client.prepare("select status, last_error from feeds where id = 'f1'").get()
    ).toEqual({ status: 'error', last_error: 'http:500' })
  })

  it('adds nothing and changes no feed if one insert fails mid-check', async () => {
    const { db, repo } = repoFor(contractFixture())
    // Make the second insert fail, to show the whole check is one transaction.
    db.$client.exec(
      `create trigger boom before insert on articles when new.title = 'Item boom' begin select raise(abort, 'boom'); end`
    )
    await expect(
      repo.applyFeedCheck(
        {
          feedId: 'f1',
          ok: true,
          url: 'https://f1.example/feed.xml',
          feed: {
            siteUrl: 'https://f1.example',
            kind: 'podcast',
            items: [
              item('ok', '2026-11-29T11:00:00.000Z'),
              item('boom', '2026-11-29T10:00:00.000Z')
            ]
          }
        },
        NOW
      )
    ).rejects.toThrow('boom')
    expect(
      db.$client.prepare("select count(*) as n from articles where title = 'Item ok'").get()
    ).toEqual({ n: 0 })
    expect(db.$client.prepare("select kind from feeds where id = 'f1'").get()).toEqual({
      kind: 'article'
    })
  })
})
