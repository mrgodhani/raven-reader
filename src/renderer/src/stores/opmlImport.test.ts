import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { FetchResult } from '@shared/types'
import { RSS } from '@/lib/__fixtures__/feeds'
import { setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from './library'
import { useOpmlImportStore } from './opmlImport'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

const { toast } = vi.hoisted(() => {
  const fn = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
  return { toast: fn }
})
vi.mock('vue-sonner', () => ({ toast }))

const OPML = `<opml version="2.0"><body>
  <outline type="rss" text="Slow Kitchen" xmlUrl="https://slowkitchen.example/feed"/>
  <outline type="rss" text="Dead Site" xmlUrl="https://dead.example/feed"/>
  <outline type="rss" text="Home NAS" xmlUrl="http://192.168.1.20/feed"/>
</body></opml>`

const feed = (url: string): FetchResult => ({
  ok: true,
  status: 200,
  url,
  contentType: 'application/rss+xml',
  body: RSS
})
const dead = (url: string): FetchResult => ({
  ok: false,
  status: 0,
  url,
  contentType: '',
  body: '',
  error: { code: 'network' }
})

let fetchText: Mock<(url: string) => Promise<FetchResult>>
let backend: Awaited<ReturnType<typeof sampleLibraryBackend>>

beforeEach(async () => {
  setActivePinia(createPinia())
  toast.mockClear()
  fetchText = vi.fn(async (url: string): Promise<FetchResult> =>
    url.includes('dead') ? dead(url) : feed(url)
  )
  ;(window as unknown as { api: unknown }).api = { platform: 'darwin' }
  setBridge({ net: { fetchText } })
  await useSettingsStore().init(createMemoryBackend())
  backend = await sampleLibraryBackend()
  await useLibraryStore().init(backend)
})

describe('the OPML import store', () => {
  it('leaves feeds on the local network unticked until the reader picks them', () => {
    const store = useOpmlImportStore()
    store.load('feeds.opml', OPML)
    expect(store.chosen.has('https://slowkitchen.example/feed')).toBe(true)
    expect(store.chosen.has('http://192.168.1.20/feed')).toBe(false)
    expect(store.chosenCount).toBe(2)
  })

  it('keeps each feed’s articles as soon as it is checked, before the rest finish', async () => {
    let release: (r: FetchResult) => void = () => {}
    fetchText.mockImplementation((url: string) =>
      url.includes('dead')
        ? new Promise<FetchResult>((resolve) => (release = resolve))
        : Promise.resolve(feed(url))
    )
    const store = useOpmlImportStore()
    const library = useLibraryStore()
    store.load('feeds.opml', OPML)
    const running = store.start()
    await flushPromises()
    expect(store.phase).toBe('importing')
    const kitchen = library.lib.feeds.find((f) => f.url === 'https://slowkitchen.example/feed')!
    await library.settled()
    const kept = await backend.page({
      account: 'local',
      source: { kind: 'feed', id: kitchen.id },
      unreadOnly: false,
      limit: 50
    })
    expect(kept.items.length).toBeGreaterThan(0)
    release(dead('https://dead.example/feed'))
    await running
    expect(store.phase).toBe('done')
  })

  it('always reaches a summary, even when recording a result fails', async () => {
    const library = useLibraryStore()
    vi.spyOn(library, 'recordCheck').mockImplementationOnce(() => {
      throw new Error('store write failed')
    })
    const store = useOpmlImportStore()
    store.load('feeds.opml', OPML)
    await store.start()
    expect(store.phase).toBe('done')
    expect(store.summary?.added).toBe(2)
  })

  it('lists each failure with its code, or save-failed when its result couldn’t be kept', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const library = useLibraryStore()
    const record = library.recordCheck
    vi.spyOn(library, 'recordCheck').mockImplementation(async (check) => {
      if (check.ok) throw new Error('store write failed')
      return record(check)
    })
    const store = useOpmlImportStore()
    store.load('feeds.opml', OPML)
    await store.start()
    const failures = [...(store.summary?.failures ?? [])].sort((a, b) =>
      a.title.localeCompare(b.title)
    )
    expect(failures.map(({ title, error }) => ({ title, error }))).toEqual([
      { title: 'Dead Site', error: { code: 'network' } },
      { title: 'Slow Kitchen', error: { code: 'save-failed' } }
    ])
    vi.restoreAllMocks()
  })

  it('says how it went when the import finishes out of sight', async () => {
    const ui = useUiStore()
    ui.view = 'reader'
    const store = useOpmlImportStore()
    store.load('feeds.opml', OPML)
    await store.start()
    // A short title and a separate count, so the toast never breaks mid-phrase beside its action.
    expect(toast).toHaveBeenCalledWith(
      'Imported 2 feeds',
      expect.objectContaining({
        description: '1 can’t be reached',
        action: expect.objectContaining({ label: 'Show failing feeds' })
      })
    )
    const { action } = toast.mock.calls[0][1] as { action: { onClick: () => void } }
    action.onClick()
    expect(ui.view).toBe('settings')
    expect(ui.settingsSection).toBe('feeds')
    expect(ui.feedsFilter).toBe('failing')
  })

  it('stays quiet when the reader is watching the import', async () => {
    const ui = useUiStore()
    ui.openSettings('import')
    const store = useOpmlImportStore()
    store.load('feeds.opml', OPML)
    await store.start()
    expect(toast).not.toHaveBeenCalled()
  })
})
