// Regression tests for the whole-PR review: each one failed before its fix.
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ArticleFilter, LibraryBackend } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { localDayRange } from '@/lib/time'
import { useArticleListStore } from './articleList'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'

vi.mock('./saveNotice', () => ({
  reportSaveError: vi.fn(),
  reportLoadError: vi.fn(),
  reportLibraryProblem: vi.fn(),
  announceLibraryProblem: vi.fn()
}))

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** A backend whose chosen methods take a while, so calls pile up in the queue. */
async function slow(
  slowMs: Partial<Record<keyof LibraryBackend, number>>
): Promise<LibraryBackend> {
  const real = await sampleLibraryBackend()
  const wrapped = { ...real } as Record<string, unknown>
  for (const name of Object.keys(slowMs) as (keyof LibraryBackend)[]) {
    const fn = real[name] as (...a: unknown[]) => Promise<unknown>
    wrapped[name] = async (...a: unknown[]) => (await delay(slowMs[name] ?? 0), fn.apply(real, a))
  }
  return wrapped as unknown as LibraryBackend
}

async function start(backend: LibraryBackend): Promise<void> {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  useArticleListStore()
  await useLibraryStore().init(backend)
}

afterEach(() => vi.useRealTimers())

describe('article list', () => {
  it('recovers after a failed page request instead of staying blank', async () => {
    const real = await sampleLibraryBackend()
    let failNext = false
    const flaky: LibraryBackend = {
      ...real,
      page: (q) =>
        failNext ? ((failNext = false), Promise.reject(new Error('boom'))) : real.page(q)
    }
    await start(flaky)
    const list = useArticleListStore()
    await list.whenIdle()
    failNext = true
    await list.reload().catch(() => undefined)
    // The next reload must still run.
    await list.reload()
    expect(list.items.length).toBeGreaterThan(0)
    expect(list.loaded).toBe(true)
  })
})

describe('library store counts', () => {
  it('count every write made while the queue was busy', async () => {
    await start(await slow({ setRead: 30 }))
    const library = useLibraryStore()
    const page = await (
      await sampleLibraryBackend()
    ).page({
      account: 'local',
      source: { kind: 'all' },
      unreadOnly: true,
      limit: 3
    })
    const before = library.counts.all
    const [a, b] = page.items.map((i) => i.id)
    library.setRead(a, true)
    library.setRead(b, true)
    await library.settled()
    expect(library.counts.all).toBe(before - 2)
  })
})

describe('feed checks while the reader edits', () => {
  it('keep a rename or move made while the check was running', async () => {
    const backend = await slow({ applyFeedCheck: 40 })
    await start(backend)
    const library = useLibraryStore()
    const feed = library.lib.feeds[0]
    const folder = library.lib.folders.find((f) => f.id !== feed.folderId)!
    const pending = library.recordCheck({
      feedId: feed.id,
      ok: false,
      url: feed.url,
      error: { code: 'http', status: 500 }
    })
    library.moveSelected([feed.id], folder.id)
    await pending
    const now = library.lib.feeds.find((f) => f.id === feed.id)!
    expect(now.folderId).toBe(folder.id)
    expect(now).toMatchObject({ status: 'error', lastError: 'http:500' })
    // And the saved copy has both, not the edit over the check's findings.
    await library.settled()
    const saved = (await backend.loadMeta()).feeds.find((f) => f.id === feed.id)!
    expect(saved).toMatchObject({ folderId: folder.id, status: 'error', lastError: 'http:500' })
  })
})

describe('deleting feeds', () => {
  it('tells open lists to reload only once the delete has been applied', async () => {
    await start(await slow({ applyMetaChange: 40 }))
    const library = useLibraryStore()
    const before = library.articlesVersion
    library.deleteSelected([library.lib.feeds[0].id])
    expect(library.articlesVersion).toBe(before)
    await library.settled()
    expect(library.articlesVersion).toBeGreaterThan(before)
  })
})

describe('Today after midnight', () => {
  it('moves to the new day when the window comes back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 29, 23, 30))
    await start(await sampleLibraryBackend())
    const library = useLibraryStore()
    const seen: ArticleFilter['today'][] = []
    const real = await sampleLibraryBackend()
    const spy: LibraryBackend = {
      ...real,
      counts: (q) => (seen.push(q.today), real.counts(q))
    }
    await start(spy)
    const store = useLibraryStore()
    const first = seen[seen.length - 1]
    expect(first).toEqual(localDayRange(new Date(2026, 10, 29, 23, 30)))
    const version = store.articlesVersion
    vi.setSystemTime(new Date(2026, 10, 30, 0, 5))
    await store.checkDay()
    await store.settled()
    expect(seen[seen.length - 1]).toEqual(localDayRange(new Date(2026, 10, 30, 0, 5)))
    expect(store.articlesVersion).toBeGreaterThan(version)
    // Nothing to do while the day hasn't changed.
    const again = store.articlesVersion
    await store.checkDay()
    expect(store.articlesVersion).toBe(again)
    void library
  })
})
