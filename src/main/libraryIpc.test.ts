// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { ERROR_CODES } from '../shared/errors'
import type { LibraryBackend, LibraryMeta, MetaChange } from '../shared/types'
import { createLibraryHandlers } from './libraryIpc'

function stub(): { lib: LibraryBackend; calls: Record<string, unknown[][]> } {
  const calls: Record<string, unknown[][]> = {}
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const spy = (name: string, result: unknown): any => {
    return async (...args: unknown[]) => {
      ;(calls[name] ??= []).push(args)
      return result
    }
  }
  const lib: LibraryBackend = {
    loadMeta: spy('loadMeta', { folders: [], feeds: [] }),
    applyMetaChange: spy('applyMetaChange', undefined),
    counts: spy('counts', { all: 0, today: 0, favourites: 0, byFeed: {} }),
    page: spy('page', { items: [], next: null }),
    get: spy('get', null),
    setRead: spy('setRead', undefined),
    toggleFavourite: spy('toggleFavourite', true),
    setFullContent: spy('setFullContent', undefined),
    markAllRead: spy('markAllRead', []),
    importItems: spy('importItems', 0),
    applyFeedCheck: spy('applyFeedCheck', { feed: null, added: 0 }),
    refreshableFeeds: spy('refreshableFeeds', []),
    lastRefreshAt: spy('lastRefreshAt', null),
    setLastRefreshAt: spy('setLastRefreshAt', undefined),
    removeAccountData: spy('removeAccountData', undefined),
    rules: spy('rules', []),
    saveRule: spy('saveRule', undefined),
    deleteRule: spy('deleteRule', undefined),
    previewRule: spy('previewRule', { matched: 0, total: 0, samples: [] })
  }
  return { lib, calls }
}

const filter = { account: 'local', source: { kind: 'all' }, unreadOnly: false }
const today = { from: '2026-11-29T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' }
const feed = {
  id: 'f1',
  title: 'T',
  url: 'https://a.example/feed.xml',
  siteUrl: 'https://a.example',
  folderId: null,
  color: '#2F5D8A',
  kind: 'article',
  status: 'ok'
}
const item = {
  guid: 'g',
  title: 't',
  url: 'https://a.example/1',
  publishedAt: '2026-11-29T00:00:00.000Z',
  summary: 's',
  contentHtml: '<p>x</p>'
}

describe('library bridge handlers', () => {
  it('has one handler per LibraryBackend method', () => {
    const { lib } = stub()
    expect(Object.keys(createLibraryHandlers(lib)).sort()).toEqual(Object.keys(lib).sort())
  })

  it('passes valid calls through and returns the result', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    await h.page({ ...filter, limit: 50, cursor: { publishedAt: today.from, id: 'f1:a' }, today })
    expect(calls.page[0][0]).toMatchObject({ limit: 50, cursor: { id: 'f1:a' } })
    expect(await h.toggleFavourite('f1:a')).toBe(true)
    await h.setRead(['f1:a', 'f1:b'], true)
    expect(calls.setRead[0]).toEqual([['f1:a', 'f1:b'], true])
  })

  it('clamps the page size to 1–200 and rejects a non-integer one', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    await h.page({ ...filter, limit: 100000 })
    await h.page({ ...filter, limit: 0 })
    await h.page({ ...filter, limit: 12.7 })
    expect(calls.page.map((c) => (c[0] as { limit: number }).limit)).toEqual([200, 1, 12])
    await expect(h.page({ ...filter, limit: '5' })).rejects.toThrow()
    await expect(h.page({ ...filter, limit: NaN })).rejects.toThrow()
    await expect(h.page(filter)).rejects.toThrow()
  })

  it('rejects malformed queries without calling the library', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    const bad: unknown[] = [
      null,
      'x',
      { ...filter, limit: 10, account: 5 },
      { ...filter, limit: 10, source: { kind: 'bogus' } },
      { ...filter, limit: 10, source: { kind: 'feed' } },
      { ...filter, limit: 10, source: { kind: 'feed', id: 7 } },
      { ...filter, limit: 10, unreadOnly: 'yes' },
      { ...filter, limit: 10, query: 5 },
      { ...filter, limit: 10, keepId: 5 },
      { ...filter, limit: 10, today: { from: 'nope', to: today.to } },
      { ...filter, limit: 10, today: { from: today.from } },
      { ...filter, limit: 10, cursor: { publishedAt: 5, id: 'a' } },
      { ...filter, limit: 10, cursor: { publishedAt: today.from } },
      { ...filter, limit: 10, cursor: 'abc' }
    ]
    for (const q of bad) await expect(h.page(q)).rejects.toThrow()
    expect(calls.page).toBeUndefined()
  })

  it('rebuilds a rule from known fields, and refuses a bad one without calling the library', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    const rule = {
      id: 'r1',
      name: '',
      enabled: true,
      match: 'all',
      action: 'hide',
      conditions: [{ field: 'title', test: 'word', value: 'ads' }],
      feedIds: null,
      createdAt: '2026-12-01T00:00:00.000Z'
    }
    await h.saveRule({ ...rule, extra: 1 })
    expect(calls.saveRule[0]).toEqual([rule])
    await h.previewRule(rule, today.from)
    expect(calls.previewRule[0]).toEqual([rule, today.from])
    await h.page({ ...filter, limit: 10, source: { kind: 'hidden', ruleId: 'r1', extra: 1 } })
    expect(calls.page[0][0]).toMatchObject({ source: { kind: 'hidden', ruleId: 'r1' } })

    await expect(h.saveRule({ ...rule, action: 'delete' })).rejects.toThrow('Invalid rule')
    await expect(h.previewRule(rule, 'soon')).rejects.toThrow()
    await expect(h.deleteRule(5)).rejects.toThrow()
    await expect(h.page({ ...filter, limit: 10, source: { kind: 'hidden' } })).rejects.toThrow()
    expect(calls.saveRule).toHaveLength(1)
    expect(calls.previewRule).toHaveLength(1)
    expect(calls.deleteRule).toBeUndefined()
  })

  it('accepts null for the optional cursor and open article', async () => {
    const { lib } = stub()
    const h = createLibraryHandlers(lib)
    await expect(
      h.page({ ...filter, limit: 10, cursor: null, keepId: null })
    ).resolves.toBeDefined()
  })

  it('validates setFullContent: id, string body, at most 2 MB', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    for (const bad of [5, '', null, 'x'.repeat(600), 'a\u0000b']) {
      await expect(h.setFullContent(bad, '<p>x</p>')).rejects.toThrow()
    }
    for (const bad of [5, null, undefined, {}]) {
      await expect(h.setFullContent('f1:a', bad)).rejects.toThrow()
    }
    await expect(h.setFullContent('f1:a', 'x'.repeat(2 * 1024 * 1024 + 1))).rejects.toThrow()
    expect(calls.setFullContent).toBeUndefined()
    await h.setFullContent('f1:a', 'x'.repeat(2 * 1024 * 1024))
    expect(calls.setFullContent[0][0]).toBe('f1:a')
  })

  it('validates ids and the read flag', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    for (const bad of [5, '', null, 'x'.repeat(600), 'a\u0000b']) {
      await expect(h.get(bad)).rejects.toThrow()
      await expect(h.toggleFavourite(bad)).rejects.toThrow()
    }
    await expect(h.setRead('f1:a', true)).rejects.toThrow()
    await expect(h.setRead(['f1:a', 5], true)).rejects.toThrow()
    await expect(h.setRead(['f1:a'], 'true')).rejects.toThrow()
    await expect(h.setRead(new Array(100_001).fill('a'), true)).rejects.toThrow()
    expect(calls.setRead).toBeUndefined()
    await expect(h.setRead(new Array(50_000).fill('a'), false)).resolves.toBeUndefined()
  })

  it('validates counts and mark-all-read filters', async () => {
    const { lib } = stub()
    const h = createLibraryHandlers(lib)
    await expect(h.counts({ account: 'local', today })).resolves.toBeDefined()
    await expect(h.counts({ account: 'local' })).rejects.toThrow()
    await expect(h.markAllRead(filter)).resolves.toEqual([])
    await expect(h.markAllRead({ ...filter, unreadOnly: 1 })).rejects.toThrow()
  })

  it('validates metadata changes', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    const good = {
      upsertFolders: [{ id: 'fo', name: 'F', accountId: 'a1' }],
      deleteFolderIds: ['x'],
      upsertFeeds: [{ ...feed, iconUrl: 'https://a.example/i.ico', accountId: 'a1' }],
      deleteFeedIds: ['y']
    }
    await h.applyMetaChange(good)
    expect(calls.applyMetaChange).toHaveLength(1)
    const bad: unknown[] = [
      null,
      { ...good, upsertFolders: 'x' },
      { ...good, upsertFolders: [{ id: 'fo' }] },
      { ...good, deleteFeedIds: [5] },
      { ...good, upsertFeeds: [{ ...feed, kind: 'blog' }] },
      { ...good, upsertFeeds: [{ ...feed, status: 'weird' }] },
      { ...good, upsertFeeds: [{ ...feed, folderId: 5 }] },
      { ...good, upsertFeeds: [{ ...feed, url: 5 }] },
      { ...good, upsertFeeds: new Array(10_001).fill(feed) }
    ]
    for (const b of bad) await expect(h.applyMetaChange(b)).rejects.toThrow()
    expect(calls.applyMetaChange).toHaveLength(1)
  })

  it('strips unknown fields from what it passes on', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    await h.applyMetaChange({
      upsertFolders: [{ id: 'fo', name: 'F', extra: 1 }],
      deleteFolderIds: [],
      upsertFeeds: [{ ...feed, extra: 1 }],
      deleteFeedIds: []
    })
    const sent = calls.applyMetaChange[0][0] as { upsertFeeds: object[]; upsertFolders: object[] }
    expect(sent.upsertFeeds[0]).not.toHaveProperty('extra')
    expect(sent.upsertFolders[0]).not.toHaveProperty('extra')
  })

  it('validates imported items and feed checks, and never takes the clock from the renderer', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    await h.importItems('f1', [
      {
        ...item,
        media: { kind: 'audio', src: 'https://a.example/a.mp3', type: 'audio/mpeg', durationSec: 5 }
      }
    ])
    expect(calls.importItems[0]).toHaveLength(2)
    await h.importItems('f1', [item], '1999-01-01T00:00:00.000Z')
    expect(calls.importItems[1]).toHaveLength(2)
    for (const items of [
      'x',
      [{ ...item, title: 5 }],
      [{ ...item, media: { kind: 'flash' } }],
      [{ ...item, media: { kind: 'audio', src: 5, type: 'a', durationSec: 1 } }]
    ]) {
      await expect(h.importItems('f1', items)).rejects.toThrow()
    }
    await expect(h.importItems(5, [item])).rejects.toThrow()

    const ok = {
      feedId: 'f1',
      ok: true,
      url: feed.url,
      feed: { siteUrl: feed.siteUrl, kind: 'podcast', items: [item] }
    }
    await h.applyFeedCheck(ok)
    await h.applyFeedCheck({
      feedId: 'f1',
      ok: false,
      url: feed.url,
      error: { code: 'http', status: 500 }
    })
    await expect(h.applyFeedCheck({ ...ok, feed: { ...ok.feed, kind: 'blog' } })).rejects.toThrow()
    await expect(h.applyFeedCheck({ feedId: 'f1', ok: false, url: feed.url })).rejects.toThrow()
    await expect(h.applyFeedCheck({ ...ok, ok: 'yes' })).rejects.toThrow()
    await expect(h.applyFeedCheck(null)).rejects.toThrow()
    expect(calls.applyFeedCheck).toHaveLength(2)
  })

  it('accepts a failed check with a known error code, and passes on only the code and status', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    const failed = (error: unknown): Record<string, unknown> => ({
      feedId: 'f1',
      ok: false,
      url: feed.url,
      error
    })
    const good = [
      ...ERROR_CODES.filter((c) => c !== 'http').map((code) => ({ code })),
      { code: 'http', status: 100 },
      { code: 'http', status: 404 },
      { code: 'http', status: 599 }
    ]
    for (const error of good) await h.applyFeedCheck(failed(error))
    expect(calls.applyFeedCheck.map(([check]) => (check as { error: unknown }).error)).toEqual(good)

    await h.applyFeedCheck({
      ...failed({ code: 'http', status: 503, message: 'Service Unavailable', stack: 'x' }),
      extra: true
    })
    await h.applyFeedCheck(failed({ code: 'network', detail: 'getaddrinfo ENOTFOUND' }))
    expect(calls.applyFeedCheck.slice(-2).map(([check]) => check)).toEqual([
      { feedId: 'f1', ok: false, url: feed.url, error: { code: 'http', status: 503 } },
      { feedId: 'f1', ok: false, url: feed.url, error: { code: 'network' } }
    ])
  })

  it('refuses a failed check whose error isn’t a known code with the right status', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    const bad: unknown[] = [
      'The site answered with HTTP 500.',
      'timeout',
      'http:404',
      null,
      [],
      {},
      ['timeout'],
      { code: 'nope' },
      { code: 'TIMEOUT' },
      { code: 'timeout ' },
      { code: '__proto__' },
      { code: 'constructor' },
      { code: 'toString' },
      { code: 5 },
      { status: 404 },
      { code: 'timeout', status: 500 },
      { code: 'network', status: null },
      { code: 'http' },
      { code: 'http', status: 0 },
      { code: 'http', status: 99 },
      { code: 'http', status: 600 },
      { code: 'http', status: 404.5 },
      { code: 'http', status: -404 },
      { code: 'http', status: '404' },
      { code: 'http', status: Number.NaN },
      { code: 'http', status: Number.POSITIVE_INFINITY },
      { code: 'http', status: null }
    ]
    for (const error of bad) {
      await expect(
        h.applyFeedCheck({ feedId: 'f1', ok: false, url: feed.url, error }),
        JSON.stringify(error)
      ).rejects.toThrow()
    }
    expect(calls.applyFeedCheck).toBeUndefined()
  })

  it('blanks unsafe links and dates in feed items instead of failing the whole import', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    await h.importItems('f1', [
      {
        ...item,
        url: 'javascript:alert(1)',
        thumbnail: 'data:text/html,x',
        publishedAt: 'yesterday'
      },
      {
        ...item,
        guid: 'g2',
        media: { kind: 'audio', src: 'file:///etc/passwd', type: 'audio/mpeg', durationSec: 1 }
      }
    ])
    const sent = calls.importItems[0][1] as Record<string, unknown>[]
    expect(sent[0]).toMatchObject({ url: '', publishedAt: '' })
    expect(sent[0]).not.toHaveProperty('thumbnail')
    expect(sent[1]).not.toHaveProperty('media')
  })

  describe('vimeo media', () => {
    const vimeo = { kind: 'video', provider: 'vimeo', videoId: '76979871', durationSec: 12 }
    const sentMedia = async (media: unknown): Promise<unknown> => {
      const { lib, calls } = stub()
      await createLibraryHandlers(lib).importItems('f1', [{ ...item, media }])
      return (calls.importItems[0][1] as Record<string, unknown>[])[0].media
    }

    it('round-trips a video without a hash, leaving no hash key', async () => {
      const out = await sentMedia(vimeo)
      expect(out).toEqual(vimeo)
      expect(out).not.toHaveProperty('hash')
    })

    it('round-trips a video with a hash', async () => {
      const withHash = { ...vimeo, hash: 'abc123def456' }
      expect(await sentMedia(withHash)).toEqual(withHash)
    })

    it('drops fields it does not know and turns a bad duration into 0', async () => {
      expect(
        await sentMedia({ ...vimeo, src: 'https://x.example', extra: 1, durationSec: 'x' })
      ).toEqual({
        ...vimeo,
        durationSec: 0
      })
    })

    it('rejects a bad id, a missing id, a bad hash', async () => {
      const { lib, calls } = stub()
      const h = createLibraryHandlers(lib)
      const bad = [
        { ...vimeo, videoId: '12ab' },
        { ...vimeo, videoId: '1234567890123456' },
        { ...vimeo, videoId: '../x' },
        { ...vimeo, videoId: 5 },
        { ...vimeo, videoId: undefined },
        { ...vimeo, hash: 'XYZ' },
        { ...vimeo, hash: 'abc' },
        { ...vimeo, hash: 'a'.repeat(33) },
        { ...vimeo, hash: 7 }
      ]
      for (const media of bad) {
        await expect(
          h.importItems('f1', [{ ...item, media }]),
          JSON.stringify(media)
        ).rejects.toThrow()
      }
      expect(calls.importItems).toBeUndefined()
    })
  })

  it('accepts a direct video file and drops one with an unsafe address', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    const video = { kind: 'video', provider: 'file', type: 'video/mp4', durationSec: 9 }
    await h.importItems('f1', [
      { ...item, media: { ...video, src: 'https://a.example/v.mp4' } },
      { ...item, guid: 'g2', media: { ...video, src: 'javascript:alert(1)' } }
    ])
    const sent = calls.importItems[0][1] as Record<string, unknown>[]
    expect(sent[0].media).toEqual({ ...video, src: 'https://a.example/v.mp4' })
    expect(sent[1]).not.toHaveProperty('media')
    await expect(h.importItems('f1', [{ ...item, media: { ...video, src: 5 } }])).rejects.toThrow()
    await h.applyFeedCheck({
      feedId: 'f1',
      ok: true,
      url: feed.url,
      feed: { siteUrl: 'javascript:x', kind: 'article', items: [] }
    })
    const check = calls.applyFeedCheck[0][0] as { feed: { siteUrl: string } }
    expect(check.feed.siteUrl).toBe('')
  })

  it('rejects feed addresses that aren’t web addresses', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    for (const f of [
      { ...feed, url: 'javascript:x' },
      { ...feed, siteUrl: 'ftp://a.example' },
      { ...feed, iconUrl: 'javascript:x' }
    ]) {
      await expect(
        h.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: [],
          upsertFeeds: [f],
          deleteFeedIds: []
        })
      ).rejects.toThrow()
    }
    await expect(
      h.applyFeedCheck({
        feedId: 'f1',
        ok: true,
        url: 'javascript:x',
        feed: { siteUrl: '', kind: 'article', items: [] }
      })
    ).rejects.toThrow()
    expect(calls.applyMetaChange).toBeUndefined()
    await h.applyMetaChange({
      upsertFolders: [],
      deleteFolderIds: [],
      upsertFeeds: [{ ...feed, siteUrl: '' }],
      deleteFeedIds: []
    })
  })

  it('imports a long feed’s newest items rather than refusing the whole feed', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    const many = Array.from({ length: 1500 }, (_, i) => ({
      ...item,
      guid: `g${i}`,
      publishedAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString()
    }))
    await h.importItems('f1', many)
    const sent = calls.importItems[0][1] as { guid: string }[]
    expect(sent).toHaveLength(1000)
    expect(sent[0].guid).toBe('g1499')
  })

  it('clips or drops one oversized field instead of failing the import', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    await h.importItems('f1', [
      {
        ...item,
        title: 'T'.repeat(10_000),
        url: 'https://a.example/' + 'x'.repeat(5_000),
        contentHtml: 'x'.repeat(3 * 1024 * 1024)
      }
    ])
    const sent = (calls.importItems[0][1] as Record<string, string>[])[0]
    expect(sent.title).toHaveLength(4096)
    expect(sent.url).toBe('')
    expect(sent.contentHtml).toBe('')
  })

  it('clips long folder and feed names, and long search text', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    await h.applyMetaChange({
      upsertFolders: [{ id: 'fo', name: 'F'.repeat(2000) }],
      deleteFolderIds: [],
      upsertFeeds: [{ ...feed, title: 'T'.repeat(5000) }],
      deleteFeedIds: []
    })
    const change = calls.applyMetaChange[0][0] as {
      upsertFolders: { name: string }[]
      upsertFeeds: { title: string }[]
    }
    expect(change.upsertFolders[0].name).toHaveLength(500)
    expect(change.upsertFeeds[0].title).toHaveLength(1000)
    await h.page({ ...filter, limit: 5, query: 'q'.repeat(2000) })
    expect((calls.page[0][0] as { query: string }).query).toHaveLength(500)
  })

  it('limits the total size of one import, not just each field', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    const big = { ...item, contentHtml: 'x'.repeat(1_500_000) }
    await expect(h.importItems('f1', new Array(10).fill(big))).resolves.toBeDefined()
    await h.importItems('f1', new Array(30).fill(big))
    const sent = (calls.importItems[calls.importItems.length - 1][1] as unknown[]).length
    expect(sent).toBeLessThan(30)
  })

  it('validates account removal', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    await h.removeAccountData('acct1')
    await expect(h.removeAccountData(5)).rejects.toThrow()
    await expect(h.removeAccountData('')).rejects.toThrow()
    expect(calls.removeAccountData).toHaveLength(1)
  })

  it('takes no arguments for loadMeta', async () => {
    const { lib } = stub()
    await expect(createLibraryHandlers(lib).loadMeta()).resolves.toEqual({ folders: [], feeds: [] })
  })
})

describe('structure of synced accounts', () => {
  // `feedbin-a1` syncs; `miniflux-b2` has no adapter, so its rows stay the reader's to edit.
  const SYNCED = 'feedbin-a1'
  const isSyncedAccount = (id: string): boolean => id === SYNCED
  const meta: LibraryMeta = {
    folders: [
      { id: 'local-folder', name: 'Mine' },
      // Not shaped like a sync id: only the stored row says whose it is.
      { id: 'legacy-folder', name: 'Tech', accountId: SYNCED },
      { id: 'mini-folder', name: 'M', accountId: 'miniflux-b2' }
    ],
    feeds: [
      { ...(feed as LibraryMeta['feeds'][number]), id: 'local-feed' },
      { ...(feed as LibraryMeta['feeds'][number]), id: 'legacy-feed', accountId: SYNCED },
      { ...(feed as LibraryMeta['feeds'][number]), id: 'mini-feed', accountId: 'miniflux-b2' }
    ]
  }
  const empty = { upsertFolders: [], deleteFolderIds: [], upsertFeeds: [], deleteFeedIds: [] }

  function setup(): {
    h: ReturnType<typeof createLibraryHandlers>
    calls: Record<string, unknown[][]>
  } {
    const { lib, calls } = stub()
    lib.loadMeta = async () => {
      ;(calls.loadMeta ??= []).push([])
      return meta
    }
    return { h: createLibraryHandlers(lib, { isSyncedAccount }), calls }
  }
  const sent = (calls: Record<string, unknown[][]>): MetaChange =>
    calls.applyMetaChange[0][0] as MetaChange

  it('drops upserts that name a synced account, and keeps the rest', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { h, calls } = setup()
    await h.applyMetaChange({
      ...empty,
      upsertFolders: [
        { id: 'new-local', name: 'N' },
        { id: 'sneaky', name: 'S', accountId: SYNCED }
      ],
      upsertFeeds: [
        { ...feed, id: 'f-local' },
        { ...feed, id: 'f-sneaky', accountId: SYNCED },
        { ...feed, id: 'f-mini', accountId: 'miniflux-b2' }
      ]
    })
    expect(sent(calls).upsertFolders.map((f) => f.id)).toEqual(['new-local'])
    expect(sent(calls).upsertFeeds.map((f) => f.id)).toEqual(['f-local', 'f-mini'])
    expect(warn).toHaveBeenCalledTimes(1)
    // The warning names no ids, titles or addresses.
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/sneaky|feedbin|a\.example/)
    warn.mockRestore()
  })

  it('drops an upsert that would move a synced row out of its account', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { h, calls } = setup()
    await h.applyMetaChange({
      ...empty,
      upsertFolders: [{ id: 'legacy-folder', name: 'Renamed' }],
      upsertFeeds: [{ ...feed, id: 'legacy-feed', title: 'Renamed' }]
    })
    // Nothing is left to apply, so nothing is written.
    expect(calls.applyMetaChange).toBeUndefined()
    warn.mockRestore()
  })

  it('attributes a deletion by the stored row’s account', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { h, calls } = setup()
    await h.applyMetaChange({
      ...empty,
      deleteFolderIds: ['local-folder', 'legacy-folder', 'mini-folder'],
      deleteFeedIds: ['local-feed', 'legacy-feed', 'mini-feed', 'missing']
    })
    expect(sent(calls).deleteFolderIds).toEqual(['local-folder', 'mini-folder'])
    expect(sent(calls).deleteFeedIds).toEqual(['local-feed', 'mini-feed', 'missing'])
    warn.mockRestore()
  })

  it('attributes a deletion by its sync id when the row isn’t stored (yet)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { h, calls } = setup()
    await h.applyMetaChange({
      ...empty,
      deleteFolderIds: [`${SYNCED}:d:Tech`, 'miniflux-b2:d:M'],
      deleteFeedIds: [`${SYNCED}:f:123`, 'local-feed'],
      upsertFeeds: [{ ...feed, id: `${SYNCED}:f:456` }]
    })
    expect(sent(calls).deleteFolderIds).toEqual(['miniflux-b2:d:M'])
    expect(sent(calls).deleteFeedIds).toEqual(['local-feed'])
    expect(sent(calls).upsertFeeds).toEqual([])
    warn.mockRestore()
  })

  it('passes Local changes through untouched, and reads nothing for an empty change', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { h, calls } = setup()
    await h.applyMetaChange(empty)
    expect(calls.loadMeta).toBeUndefined()
    expect(calls.applyMetaChange).toHaveLength(1)
    const local = {
      upsertFolders: [{ id: 'local-folder', name: 'Renamed' }],
      deleteFolderIds: ['x'],
      upsertFeeds: [{ ...feed, id: 'local-feed' }],
      deleteFeedIds: ['y']
    }
    await h.applyMetaChange(local)
    expect(calls.applyMetaChange[1][0]).toEqual(local)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('checks nothing without the option, as before sync', async () => {
    const { lib, calls } = stub()
    await createLibraryHandlers(lib).applyMetaChange({
      ...empty,
      upsertFeeds: [{ ...feed, accountId: SYNCED }],
      deleteFeedIds: [`${SYNCED}:f:1`]
    })
    expect(calls.loadMeta).toBeUndefined()
    expect(sent(calls).upsertFeeds).toHaveLength(1)
    expect(sent(calls).deleteFeedIds).toHaveLength(1)
  })

  it('still lets a synced account’s data be removed', async () => {
    const { h, calls } = setup()
    await h.removeAccountData(SYNCED)
    expect(calls.removeAccountData).toEqual([[SYNCED]])
  })
})

describe('refresh handlers', () => {
  it('passes a 304 check and the validators on, and drops unsafe validators', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    await h.applyFeedCheck({
      feedId: 'f1',
      ok: true,
      notModified: true,
      url: feed.url,
      etag: '"v1"',
      lastModified: 'bad\r\nvalue',
      extra: 1
    })
    expect(calls.applyFeedCheck[0][0]).toEqual({
      feedId: 'f1',
      ok: true,
      notModified: true,
      url: feed.url,
      etag: '"v1"'
    })
  })

  it('accepts only a real time for the last refresh', async () => {
    const { lib, calls } = stub()
    const h = createLibraryHandlers(lib)
    await h.setLastRefreshAt('2026-12-01T10:00:00Z')
    expect(calls.setLastRefreshAt[0]).toEqual(['2026-12-01T10:00:00.000Z'])
    await expect(h.setLastRefreshAt('yesterday')).rejects.toThrow()
    await expect(h.setLastRefreshAt(5)).rejects.toThrow()
    expect(calls.setLastRefreshAt).toHaveLength(1)
  })
})
