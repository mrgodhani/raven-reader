import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SERVICES } from '@shared/sync/services'
import { initI18n, resetI18nForTests, useI18n } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { restoreServices } from '@/test/managedAccount'
import FeedsSettings from './FeedsSettings.vue'

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

// Dialogs portal into <body>, so the page is attached to the real document.
const mountPage = () => mount(FeedsSettings, { attachTo: document.body })

afterEach(() => {
  resetI18nForTests()
  restoreServices()
})

describe('FeedsSettings', () => {
  it('sorts feeds by title in the interface language and re-sorts when it changes', async () => {
    const library = useLibraryStore()
    const folderId = library.lib.folders[0].id
    const titles = ['张', '李', '王']
    const ids = titles.map((title, i) => {
      const r = library.addFeed({ url: `https://name${i}.example/feed`, folderId, title })
      if (!r.ok) throw new Error(`could not add ${title}`)
      return r.id
    })
    await initI18n(['en'])
    const w = mountPage()
    const order = (): string[] =>
      w
        .findAll('[data-select-feed]')
        .map((el) => el.attributes('data-select-feed')!)
        .filter((id) => ids.includes(id))
        .map((id) => library.lib.feeds.find((f) => f.id === id)!.title)
    expect(order()).toEqual(['张', '李', '王'])

    useSettingsStore().state.language = 'zh-CN'
    await vi.waitFor(() => expect(useI18n().uiLocale.value).toBe('zh-CN'))
    await flushPromises()
    expect(order()).toEqual(['李', '王', '张'])
    w.unmount()
  })

  it('lists every subscribed feed', () => {
    const w = mountPage()
    for (const feed of useLibraryStore().lib.feeds) expect(w.text()).toContain(feed.title)
    w.unmount()
  })

  it('selects all feeds and shows the bulk action bar', async () => {
    const w = mountPage()
    await w.get('[data-action="select-all"]').trigger('click')
    const count = useLibraryStore().lib.feeds.length
    expect(w.get('[data-bulk-bar]').text()).toContain(`${count} selected`)
    w.unmount()
  })

  it('moves the selected feeds to another folder in one action', async () => {
    const w = mountPage()
    const library = useLibraryStore()
    const [a, b] = library.lib.feeds
    const target = library.lib.folders.find((f) => f.id !== a.folderId)!
    await w.get(`[data-select-feed="${a.id}"]`).trigger('click')
    await w.get(`[data-select-feed="${b.id}"]`).trigger('click')
    library.moveSelected([a.id, b.id], target.id)
    await flushPromises()
    expect(library.lib.feeds.find((f) => f.id === a.id)?.folderId).toBe(target.id)
    expect(library.lib.feeds.find((f) => f.id === b.id)?.folderId).toBe(target.id)
    w.unmount()
  })

  it('asks for confirmation before deleting selected feeds', async () => {
    const w = mountPage()
    const library = useLibraryStore()
    const feed = library.lib.feeds[0]
    await w.get(`[data-select-feed="${feed.id}"]`).trigger('click')
    await w.get('[data-action="bulk-delete"]').trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(document.body.textContent).toMatch(/Delete 1 feed\?/))
    expect(library.lib.feeds.some((f) => f.id === feed.id)).toBe(true)
    w.unmount()
  })
})

describe('the Can’t reach filter', () => {
  it('lists feeds whose last check failed, not paused ones', async () => {
    const library = useLibraryStore()
    const [failing, paused] = library.lib.feeds.filter((f) => f.status === 'ok')
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.map((f) =>
        f.id === failing.id
          ? { ...f, status: 'error' as const, lastError: 'HTTP 500' }
          : f.id === paused.id
            ? { ...f, status: 'paused' as const }
            : f
      )
    }
    const { useUiStore } = await import('@/stores/ui')
    useUiStore().feedsFilter = 'failing'
    const w = mountPage()
    await flushPromises()
    expect(w.find(`[data-select-feed="${failing.id}"]`).exists()).toBe(true)
    expect(w.find(`[data-select-feed="${paused.id}"]`).exists()).toBe(false)
    w.unmount()
  })
})

describe('a failing feed’s status', () => {
  it('has the reason in words as its tooltip, or the stored sentence as it is', async () => {
    const library = useLibraryStore()
    const [coded, legacy, paused] = library.lib.feeds.filter((f) => f.status === 'ok')
    const sentence = 'The site answered with HTTP 500.'
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.map((f) =>
        f.id === coded.id
          ? { ...f, status: 'error' as const, lastError: 'not-a-feed' }
          : f.id === legacy.id
            ? { ...f, status: 'error' as const, lastError: sentence }
            : f.id === paused.id
              ? { ...f, status: 'paused' as const }
              : f
      )
    }
    const w = mountPage()
    await flushPromises()
    const status = (feedId: string) =>
      w
        .findAll('tbody tr')
        .find((tr) => tr.find(`[data-select-feed="${feedId}"]`).exists())!
        .find('td:nth-last-child(2) span')
    expect(status(coded.id).attributes('title')).toBe('This address isn’t a feed.')
    expect(status(legacy.id).attributes('title')).toBe(sentence)
    expect(status(paused.id).attributes()).not.toHaveProperty('title')
    w.unmount()
  })
})

describe('Feeds & folders across accounts', () => {
  it('manages the open account, and says so when a sync account has nothing yet', async () => {
    const settings = useSettingsStore()
    settings.state.accounts.push({
      id: 'freshrss-1',
      service: 'freshrss',
      name: 'Home',
      serverUrl: 'https://rss.example.net',
      username: 'me',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    })
    const w = mountPage()
    const localFeed = useLibraryStore().lib.feeds[0]
    expect(w.find(`[data-select-feed="${localFeed.id}"]`).exists()).toBe(true)
    expect(w.get('[data-feeds-account]').text()).toContain('Local')

    settings.state.account = 'freshrss-1'
    await flushPromises()
    expect(w.find(`[data-select-feed="${localFeed.id}"]`).exists()).toBe(false)
    expect(w.text()).toContain('Home isn’t connected yet')
    expect(w.findAll('button').some((b) => b.text().includes('Add feed'))).toBe(false)
    w.unmount()
  })

  it('shows an account Raven can only read as read-only, with a link to its service', async () => {
    SERVICES.feedbin = { ...SERVICES.feedbin, manage: null }
    const settings = useSettingsStore()
    settings.state.accounts.push({
      id: 'feedbin-1',
      service: 'feedbin',
      serverUrl: 'https://api.feedbin.com',
      username: 'me@example.com',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    })
    const lib = useLibraryStore()
    lib.lib.folders.push({
      ...lib.lib.folders[0],
      id: 'fb-folder',
      name: 'News',
      accountId: 'feedbin-1'
    })
    lib.lib.feeds.push({
      ...lib.lib.feeds[0],
      id: 'fb-feed',
      title: 'Remote feed',
      folderId: 'fb-folder',
      accountId: 'feedbin-1'
    })
    const w = mountPage()
    settings.state.account = 'feedbin-1'
    await flushPromises()
    expect(w.get('[data-managed-on-service]').text()).toContain('managed on Feedbin')
    expect(w.get('[data-action="open-service"]').text()).toBe('Open Feedbin')
    const row = w.get('[data-select-feed="fb-feed"]')
    expect(row.attributes('disabled') ?? row.attributes('data-disabled')).toBeDefined()
    expect(w.get('[data-action="select-all"]').attributes('data-disabled')).toBeDefined()
    expect(w.find('[aria-label="Actions for Remote feed"]').exists()).toBe(false)
    const folderButtons = w.findAll('ul button')
    expect(folderButtons.length).toBeGreaterThan(0)
    for (const b of folderButtons) expect(b.attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('leaves Local editable and shows no managed-elsewhere line', () => {
    const w = mountPage()
    expect(w.find('[data-managed-on-service]').exists()).toBe(false)
    expect(w.get('[data-action="select-all"]').attributes('data-disabled')).toBeUndefined()
    w.unmount()
  })
})
