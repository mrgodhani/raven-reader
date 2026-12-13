import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchResult, SaveFileResult } from '@shared/types'
import { initI18n, resetI18nForTests, useI18n } from '@/composables/useI18n'
import { RSS } from '@/lib/__fixtures__/feeds'
import { setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import ImportExportSettings from './ImportExportSettings.vue'

const OPML = `<?xml version="1.0"?>
<opml version="2.0"><head><title>From Feedly</title></head><body>
  <outline text="Cooking">
    <outline type="rss" text="Slow Kitchen" xmlUrl="https://slowkitchen.example/feed"/>
    <outline type="rss" text="Bread Notes" xmlUrl="https://bread.example/rss"/>
  </outline>
  <outline text="Design">
    <outline type="rss" text="Grid Theory" xmlUrl="https://gridtheory.example/rss"/>
    <outline type="rss" text="Kerning Club" xmlUrl="https://kerning.example/feed"/>
  </outline>
  <outline type="rss" text="Dead Site" xmlUrl="https://dead.example/feed"/>
</body></opml>`

const fetchText = vi.fn(async (url: string): Promise<FetchResult> =>
  url.includes('dead')
    ? { ok: false, status: 0, url, contentType: '', body: '', error: { code: 'network' } }
    : { ok: true, status: 200, url, contentType: 'application/rss+xml', body: RSS }
)
const openOpml = vi.fn(async () => ({ ok: true as const, name: 'feedly.opml', text: OPML }))
const saveOpml = vi.fn<(xml: string, name: string) => Promise<SaveFileResult>>(async () => ({
  ok: true,
  path: '/Users/me/Downloads/raven.opml'
}))

beforeEach(async () => {
  setActivePinia(createPinia())
  ;(window as unknown as { api: unknown }).api = { platform: 'darwin' }
  setBridge({
    net: { fetchText },
    opml: { open: openOpml, save: saveOpml, showSaved: vi.fn() }
  })
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

afterEach(() => {
  document.body.innerHTML = ''
  resetI18nForTests()
})

async function preview() {
  const w = mount(ImportExportSettings, { attachTo: document.body })
  await w.get('[data-action="choose-opml"]').trigger('click')
  await flushPromises()
  return w
}

describe('ImportExportSettings', () => {
  it('lists folders to export in the interface language order', async () => {
    const NAMES = ['张', '李', '王']
    const library = useLibraryStore()
    for (const name of NAMES) expect(library.addFolder(name)).toMatchObject({ ok: true })
    await library.settled()
    await initI18n(['en'])
    const w = mount(ImportExportSettings, { attachTo: document.body })
    const order = (): string[] =>
      w
        .findAll('li')
        .map((li) => li.text())
        .flatMap((text) => NAMES.filter((name) => text.includes(name)))
    await w
      .findAll('label')
      .find((l) => l.text() === 'Choose folders')!
      .get('button')
      .trigger('click')
    await flushPromises()
    expect(order()).toEqual(['张', '李', '王'])

    useSettingsStore().state.language = 'zh-CN'
    await vi.waitFor(() => expect(useI18n().uiLocale.value).toBe('zh-CN'))
    await flushPromises()
    expect(order()).toEqual(['李', '王', '张'])
    w.unmount()
  })

  it('previews a chosen OPML file before importing anything', async () => {
    const w = await preview()
    const before = useLibraryStore().lib.feeds.length
    expect(w.text()).toContain('feedly.opml')
    expect(w.text()).toContain('5 feeds in 2 folders')
    expect(w.text()).toContain('4 new · 1 already following')
    expect(w.get('[data-feed-row="https://gridtheory.example/rss"]').text()).toContain('Following')
    expect(w.get('[data-action="import"]').text()).toBe('Import 4 feeds')
    expect(useLibraryStore().lib.feeds.length).toBe(before)
    w.unmount()
  })

  it('lowers the count when a folder is unticked', async () => {
    const w = await preview()
    await w.get('[data-folder-toggle="Cooking"]').trigger('click')
    expect(w.get('[data-action="import"]').text()).toBe('Import 2 feeds')
    w.unmount()
  })

  it('imports the chosen feeds, checks each one and reports what failed', async () => {
    const w = await preview()
    await w.get('[data-action="import"]').trigger('click')
    await vi.waitFor(() => expect(w.find('[data-import-summary]').exists()).toBe(true))
    const library = useLibraryStore()
    expect(library.lib.folders.some((f) => f.name === 'Cooking')).toBe(true)
    expect(library.lib.feeds.find((f) => f.url === 'https://dead.example/feed')).toMatchObject({
      status: 'error',
      lastError: 'network'
    })
    expect(w.get('[data-import-summary]').text()).toMatch(/Added 4 feeds/)
    expect(w.get('[data-import-summary]').text()).toMatch(/1 feed couldn’t be reached/)
    expect(w.get('[data-import-summary] li').text()).toBe('Dead Site: Couldn’t reach the site.')
    w.unmount()
  })

  it('says in words why an entry in the file can’t be imported', async () => {
    openOpml.mockResolvedValueOnce({
      ok: true,
      name: 'odd.opml',
      text: `<opml version="2.0"><body>
        <outline type="rss" text="Web" xmlUrl="https://web.example/feed"/>
        <outline type="rss" text="Mail" xmlUrl="mailto:someone@example.com"/>
        <outline type="rss" text="Nothing"/>
      </body></opml>`
    })
    const w = await preview()
    const reasons = w.findAll('details li').map((li) => li.text())
    expect(reasons).toEqual([
      'Mail: The address isn’t a web address.',
      'Nothing: There’s no feed address.'
    ])
    w.unmount()
  })

  it('shows feeds already followed without a checkbox, and toggles a row from anywhere on it', async () => {
    const w = await preview()
    const following = w.get('[data-feed-row="https://gridtheory.example/rss"]')
    expect(following.find('[role="checkbox"]').exists()).toBe(false)
    expect(following.classes()).not.toContain('opacity-70')
    // A followed feed looks the way it already does in the library.
    const known = useLibraryStore().lib.feeds.find(
      (f) => f.url === 'https://gridtheory.example/rss'
    )!
    const hex = known.color.replace('#', '')
    const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')
    expect(following.get('span[aria-hidden="true"][style]').attributes('style')).toContain(
      `rgb(${rgb})`
    )
    const kerning = w.get('[data-feed-row="https://kerning.example/feed"]')
    expect(kerning.get('[role="checkbox"]').attributes('data-state')).toBe('checked')
    await kerning.get('[data-feed-title]').trigger('click')
    expect(kerning.get('[role="checkbox"]').attributes('data-state')).toBe('unchecked')
    expect(w.get('[data-action="import"]').text()).toBe('Import 3 feeds')
    w.unmount()
  })

  it('marks local-network feeds and duplicates instead of hiding them', async () => {
    openOpml.mockResolvedValueOnce({
      ok: true,
      name: 'home.opml',
      text: `<opml version="2.0"><body>
        <outline type="rss" text="Home NAS" xmlUrl="http://192.168.1.20/feed"/>
        <outline type="rss" text="Web" xmlUrl="https://web.example/feed"/>
        <outline type="rss" text="Web again" xmlUrl="https://web.example/feed"/>
      </body></opml>`
    })
    const w = await preview()
    const nas = w.get('[data-feed-row="http://192.168.1.20/feed"]')
    expect(nas.text()).toContain('Local network')
    expect(nas.get('[role="checkbox"]').attributes('data-state')).toBe('unchecked')
    expect(w.text()).toContain('1 duplicate merged')
    expect(w.get('[data-action="import"]').text()).toBe('Import 1 feed')
    w.unmount()
  })

  it('exports the whole library as OPML through the save dialog', async () => {
    const w = mount(ImportExportSettings, { attachTo: document.body })
    await w.get('[data-action="export"]').trigger('click')
    await flushPromises()
    expect(saveOpml).toHaveBeenCalledWith(
      expect.stringContaining('xmlUrl="https://marginsandmeasures.example/feed"'),
      expect.stringMatching(/^Raven Reader subscriptions \d{4}-\d{2}-\d{2}\.opml$/)
    )
    w.unmount()
  })

  it('imports into and exports from Local, whichever account is open', async () => {
    const settings = useSettingsStore()
    const library = useLibraryStore()
    settings.state.accounts.push({
      id: 'miniflux-1',
      service: 'miniflux',
      serverUrl: 'https://reader.example.com',
      username: '',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    })
    settings.state.account = 'miniflux-1'
    library.lib = {
      ...library.lib,
      feeds: [
        ...library.lib.feeds,
        {
          ...library.lib.feeds[0],
          id: 'synced',
          url: 'https://synced.example/feed',
          accountId: 'miniflux-1'
        }
      ]
    }
    const w = mount(ImportExportSettings, { attachTo: document.body })
    expect(w.text()).toContain('Imported feeds are added to Local.')
    await w.get('[data-action="export"]').trigger('click')
    await flushPromises()
    const xml = saveOpml.mock.calls.at(-1)![0]
    expect(xml).toContain('marginsandmeasures.example')
    expect(xml).not.toContain('synced.example')
    await w.get('[data-action="choose-opml"]').trigger('click')
    await flushPromises()
    await w.get('[data-action="import"]').trigger('click')
    await vi.waitFor(() => expect(w.find('[data-import-summary]').exists()).toBe(true))
    expect(
      library.lib.feeds.find((f) => f.url === 'https://kerning.example/feed')?.accountId
    ).toBeUndefined()
    w.unmount()
  })
})
