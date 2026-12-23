import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { CodedError } from '@shared/errors'
import type { Article, LibraryBackend } from '@shared/types'
import type { FullArticleResult } from '@/lib/fullArticle'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { reportSaveError } from './saveNotice'
import { useFullArticleStore } from './fullArticle'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'

vi.mock('./saveNotice', () => ({
  reportSaveError: vi.fn(),
  reportLoadError: vi.fn(),
  reportLibraryProblem: vi.fn(),
  announceLibraryProblem: vi.fn()
}))

// Each call to fetchFullArticle waits until the test settles it, so requests can interleave.
type Pending = { url: string; resolve: (result: FullArticleResult) => void }
const pending: Pending[] = []
const fetchFullArticle = vi.fn(
  (article: Pick<Article, 'url'>) =>
    new Promise<FullArticleResult>((resolve) => pending.push({ url: article.url, resolve }))
)
vi.mock('@/lib/fullArticle', () => ({
  fetchFullArticle: (article: Pick<Article, 'url'>) => fetchFullArticle(article)
}))

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

function answer(url: string, result: FullArticleResult): void {
  const i = pending.findIndex((p) => p.url === url)
  if (i < 0) throw new Error(`no pending fetch for ${url}`)
  pending.splice(i, 1)[0].resolve(result)
}

const fullHtml = (label: string): string => `<p>${label} ${'full text '.repeat(40)}</p>`

let backend: LibraryBackend

async function start(b?: LibraryBackend): Promise<void> {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  backend = b ?? (await sampleLibraryBackend())
  await useLibraryStore().init(backend)
}

/** Opens an article the way the reader does: fetched by id, held reactively. */
async function open(id: string): Promise<Article> {
  const found = await backend.get(id)
  if (!found) throw new Error(`no article ${id}`)
  return reactive(found) as Article
}

/** Ids of sample articles without saved full text, each with its own address. */
async function plainIds(count: number): Promise<string[]> {
  const page = await backend.page({
    account: 'local',
    source: { kind: 'all' },
    unreadOnly: false,
    limit: 200
  })
  const ids: string[] = []
  const urls = new Set<string>()
  for (const row of page.items) {
    const a = await backend.get(row.id)
    if (a && !a.fullContentHtml && a.url && !urls.has(a.url)) {
      ids.push(a.id)
      urls.add(a.url)
    }
    if (ids.length === count) break
  }
  if (ids.length < count) throw new Error('not enough sample articles without full text')
  return ids
}

async function savedIdWithFull(): Promise<string> {
  const page = await backend.page({
    account: 'local',
    source: { kind: 'all' },
    unreadOnly: false,
    limit: 200
  })
  for (const row of page.items) {
    const a = await backend.get(row.id)
    if (a?.fullContentHtml) return a.id
  }
  throw new Error('no sample article with full text')
}

beforeEach(async () => {
  pending.length = 0
  fetchFullArticle.mockClear()
  vi.mocked(reportSaveError).mockClear()
  await start()
})

describe('the full-article store', () => {
  it('starts idle, showing the feed text, with no error', async () => {
    const [id] = await plainIds(1)
    const article = await open(id)
    const store = useFullArticleStore()
    expect(store.stateFor(id)).toBe('idle')
    expect(store.errorFor(id)).toBeUndefined()
    expect(store.showingFull(article)).toBe(false)
    expect(fetchFullArticle).not.toHaveBeenCalled()
  })

  it('says which text is on screen, and its HTML, as the reader switches', async () => {
    const [id] = await plainIds(1)
    const article = await open(id)
    const store = useFullArticleStore()
    expect(store.shown(article)).toEqual({ text: 'feed', html: article.contentHtml })
    article.fullContentHtml = fullHtml('A')
    expect(store.shown(article)).toEqual({ text: 'full', html: fullHtml('A') })
    store.toggle(article)
    expect(store.shown(article)).toEqual({ text: 'feed', html: article.contentHtml })
  })

  it('can fetch an article with a web address, but not a podcast or video', async () => {
    const [id] = await plainIds(1)
    const article = { ...(await open(id)), url: 'https://example.com/a' }
    const store = useFullArticleStore()
    expect(store.canFetch(article)).toBe(true)
    expect(store.canFetch({ ...article, url: 'file:///a' })).toBe(false)
    const media = {
      kind: 'audio',
      src: 'https://e.example/a.mp3',
      type: '',
      durationSec: 0
    } as const
    expect(store.canFetch({ ...article, media })).toBe(false)
  })

  it('loads, then saves a success, updates the open article and shows it', async () => {
    const [id] = await plainIds(1)
    const article = await open(id)
    const store = useFullArticleStore()
    const done = store.request(article)
    expect(store.stateFor(id)).toBe('loading')
    expect(store.showingFull(article)).toBe(false)

    answer(article.url, { ok: true, html: fullHtml('A') })
    await done
    await useLibraryStore().settled()

    expect(store.stateFor(id)).toBe('idle')
    expect(store.showingFull(article)).toBe(true)
    expect(article.fullContentHtml).toBe(fullHtml('A'))
    expect(store.fullHtmlFor(article)).toBe(fullHtml('A'))
    expect((await backend.get(id))?.fullContentHtml).toBe(fullHtml('A'))
    // Feed text is never overwritten.
    expect((await backend.get(id))?.contentHtml).toBe(article.contentHtml)
  })

  it('keeps the feed text and saves nothing when the page has nothing more', async () => {
    const [id] = await plainIds(1)
    const article = await open(id)
    const store = useFullArticleStore()
    const done = store.request(article)
    answer(article.url, { ok: true, html: null })
    await done
    await useLibraryStore().settled()

    expect(store.stateFor(id)).toBe('nothing-more')
    expect(store.errorFor(id)).toBeUndefined()
    expect(store.showingFull(article)).toBe(false)
    expect(store.fullHtmlFor(article)).toBeUndefined()
    expect((await backend.get(id))?.fullContentHtml).toBeUndefined()

    // Pressing again looks again: the page may have changed.
    store.toggle(article)
    expect(store.stateFor(id)).toBe('loading')
    expect(fetchFullArticle).toHaveBeenCalledTimes(2)
  })

  it('records the coded error on failure and saves nothing', async () => {
    const [id] = await plainIds(1)
    const article = await open(id)
    const store = useFullArticleStore()
    const error: CodedError = { code: 'http', status: 404 }
    const done = store.request(article)
    answer(article.url, { ok: false, error })
    await done
    await useLibraryStore().settled()

    expect(store.stateFor(id)).toBe('error')
    expect(store.errorFor(id)).toEqual(error)
    expect(store.showingFull(article)).toBe(false)
    expect(article.fullContentHtml).toBeUndefined()
    expect((await backend.get(id))?.fullContentHtml).toBeUndefined()
  })

  it('treats a fetch that throws as a network error', async () => {
    const [id] = await plainIds(1)
    const article = await open(id)
    const store = useFullArticleStore()
    fetchFullArticle.mockImplementationOnce(() => Promise.reject(new Error('boom')))
    await store.request(article)
    expect(store.stateFor(id)).toBe('error')
    expect(store.errorFor(id)).toEqual({ code: 'network' })
  })

  it('tries again after a failure, clearing the error while it loads', async () => {
    const [id] = await plainIds(1)
    const article = await open(id)
    const store = useFullArticleStore()
    const first = store.request(article)
    answer(article.url, { ok: false, error: { code: 'no-article' } })
    await first

    const second = store.request(article)
    expect(store.stateFor(id)).toBe('loading')
    expect(store.errorFor(id)).toBeUndefined()
    answer(article.url, { ok: true, html: fullHtml('A') })
    await second
    expect(store.stateFor(id)).toBe('idle')
    expect(store.showingFull(article)).toBe(true)
  })

  it('ignores a second request while one is loading', async () => {
    const [id] = await plainIds(1)
    const article = await open(id)
    const store = useFullArticleStore()
    const first = store.request(article)
    const second = store.request(article)
    expect(fetchFullArticle).toHaveBeenCalledTimes(1)
    answer(article.url, { ok: true, html: fullHtml('A') })
    await Promise.all([first, second])
    expect(fetchFullArticle).toHaveBeenCalledTimes(1)
    expect(store.showingFull(article)).toBe(true)
  })

  it('sends each of two interleaved results only to its own article', async () => {
    const [idA, idB] = await plainIds(2)
    const a = await open(idA)
    const b = await open(idB)
    const store = useFullArticleStore()
    const doneA = store.request(a)
    const doneB = store.request(b)

    // B answers first, then A fails.
    answer(b.url, { ok: true, html: fullHtml('B') })
    await doneB
    expect(store.stateFor(idA)).toBe('loading')
    expect(store.stateFor(idB)).toBe('idle')
    expect(b.fullContentHtml).toBe(fullHtml('B'))
    expect(a.fullContentHtml).toBeUndefined()

    answer(a.url, { ok: false, error: { code: 'timeout' } })
    await doneA
    await useLibraryStore().settled()
    expect(store.stateFor(idA)).toBe('error')
    expect(store.errorFor(idB)).toBeUndefined()
    expect(store.showingFull(a)).toBe(false)
    expect(store.showingFull(b)).toBe(true)
    expect((await backend.get(idA))?.fullContentHtml).toBeUndefined()
    expect((await backend.get(idB))?.fullContentHtml).toBe(fullHtml('B'))
  })

  it('saves a result to its own article after the reader has moved on', async () => {
    const [idA, idB] = await plainIds(2)
    const a = await open(idA)
    const store = useFullArticleStore()
    const doneA = store.request(a)

    // The reader opens B; A's answer arrives while B is on screen.
    const b = await open(idB)
    answer(a.url, { ok: true, html: fullHtml('A') })
    await doneA
    await useLibraryStore().settled()

    expect(b.fullContentHtml).toBeUndefined()
    expect(store.showingFull(b)).toBe(false)
    expect(store.stateFor(idB)).toBe('idle')
    expect((await backend.get(idA))?.fullContentHtml).toBe(fullHtml('A'))
    expect((await backend.get(idB))?.fullContentHtml).toBeUndefined()

    // Coming back to A, freshly read from the library, it opens with the full text.
    const again = await open(idA)
    expect(store.showingFull(again)).toBe(true)
  })

  it('still shows the text this session when saving fails, and the save notice fires', async () => {
    const real = await sampleLibraryBackend()
    const failing: LibraryBackend = {
      ...real,
      setFullContent: () => Promise.reject(new Error('disk full'))
    }
    await start(failing)
    const [id] = await plainIds(1)
    const article = await open(id)
    const store = useFullArticleStore()
    const done = store.request(article)
    answer(article.url, { ok: true, html: fullHtml('A') })
    await done
    await useLibraryStore().settled()
    await settle()

    expect(reportSaveError).toHaveBeenCalledTimes(1)
    expect(store.stateFor(id)).toBe('idle')
    expect(store.showingFull(article)).toBe(true)

    // Reopened from the library, which has no full text, the session's copy is still shown.
    const again = await open(id)
    expect(again.fullContentHtml).toBeUndefined()
    expect(store.showingFull(again)).toBe(true)
    expect(store.fullHtmlFor(again)).toBe(fullHtml('A'))
  })

  it('opens an article with saved full text showing it, and toggles with no fetch', async () => {
    const id = await savedIdWithFull()
    const article = await open(id)
    const store = useFullArticleStore()
    expect(store.showingFull(article)).toBe(true)

    store.toggle(article)
    expect(store.showingFull(article)).toBe(false)
    expect(store.stateFor(id)).toBe('idle')

    // The choice lasts for the session, across reopening.
    expect(store.showingFull(await open(id))).toBe(false)

    store.toggle(article)
    expect(store.showingFull(article)).toBe(true)
    expect(fetchFullArticle).not.toHaveBeenCalled()
  })

  it('does not fetch again when asked for text it already has', async () => {
    const id = await savedIdWithFull()
    const article = await open(id)
    const store = useFullArticleStore()
    store.toggle(article)
    await store.request(article)
    expect(fetchFullArticle).not.toHaveBeenCalled()
    expect(store.showingFull(article)).toBe(true)
  })

  it('starts a fetch when toggled on an article with no full text', async () => {
    const [id] = await plainIds(1)
    const article = await open(id)
    const store = useFullArticleStore()
    store.toggle(article)
    expect(store.stateFor(id)).toBe('loading')
    store.toggle(article)
    expect(fetchFullArticle).toHaveBeenCalledTimes(1)
    answer(article.url, { ok: true, html: fullHtml('A') })
    await settle()
    expect(store.showingFull(article)).toBe(true)
  })

  describe('seedPreview (development builds only)', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('seeds loading with no fetch and no save', async () => {
      const [id] = await plainIds(1)
      const article = await open(id)
      const store = useFullArticleStore()
      store.seedPreview(id, 'loading')
      expect(store.stateFor(id)).toBe('loading')
      expect(store.errorFor(id)).toBeUndefined()
      expect(fetchFullArticle).not.toHaveBeenCalled()
      await useLibraryStore().settled()
      expect((await backend.get(id))?.fullContentHtml).toBeUndefined()
      expect(store.showingFull(article)).toBe(false)
    })

    it('seeds a named error with no fetch and no save', async () => {
      const [id] = await plainIds(1)
      const article = await open(id)
      const store = useFullArticleStore()
      store.seedPreview(id, { code: 'no-article' })
      expect(store.stateFor(id)).toBe('error')
      expect(store.errorFor(id)).toEqual({ code: 'no-article' })
      expect(fetchFullArticle).not.toHaveBeenCalled()
      await useLibraryStore().settled()
      expect((await backend.get(id))?.fullContentHtml).toBeUndefined()
      expect(store.showingFull(article)).toBe(false)
    })

    it('seeds shown full text for the session, leaving the article and library untouched', async () => {
      const [id] = await plainIds(1)
      const article = await open(id)
      const store = useFullArticleStore()
      store.seedPreview(id, { html: fullHtml('P') })
      expect(store.stateFor(id)).toBe('idle')
      expect(store.errorFor(id)).toBeUndefined()
      expect(store.showingFull(article)).toBe(true)
      expect(store.fullHtmlFor(article)).toBe(fullHtml('P'))
      expect(article.fullContentHtml).toBeUndefined()
      expect(fetchFullArticle).not.toHaveBeenCalled()
      await useLibraryStore().settled()
      expect((await backend.get(id))?.fullContentHtml).toBeUndefined()
    })

    it('does nothing outside a development build', async () => {
      vi.stubEnv('DEV', false)
      const [id] = await plainIds(1)
      const article = await open(id)
      const store = useFullArticleStore()
      store.seedPreview(id, 'loading')
      store.seedPreview(id, { code: 'no-article' })
      store.seedPreview(id, { html: fullHtml('P') })
      expect(store.stateFor(id)).toBe('idle')
      expect(store.errorFor(id)).toBeUndefined()
      expect(store.showingFull(article)).toBe(false)
    })
  })
})
