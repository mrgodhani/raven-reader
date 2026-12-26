import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import type { AccountSyncStatus } from '@shared/sync/types'
import type { Feed, RavenApi, SyncAccount } from '@shared/types'
import type { UpdatePhase, UpdateStatus } from '@shared/update'
import { resetI18nForTests, setSessionLanguage } from '@/composables/useI18n'
import { resetBridge, setBridge } from '@/lib/bridge/port'
import { createMemoryLibrary } from '@/lib/libraryBackend'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { emptyLibrary } from '@/stores/defaults'
import { useLibraryStore } from '@/stores/library'
import { useOpmlImportStore } from '@/stores/opmlImport'
import { useRefreshStore } from '@/stores/refresh'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { useUpdateStore } from '@/stores/update'
import { bandHeight, WIN32_BAND, WINDOW_CASES } from '@/test/windowInset'
import Sidebar from './Sidebar.vue'

// These tests include a service with no adapter; Miniflux stands in as one.
vi.mock('@shared/sync/services', async (importOriginal) =>
  (await import('@/test/withoutAdapter')).withoutAdapter(await importOriginal(), 'miniflux')
)

// The platform the window-controls tests run as; null leaves the real answer.
const fakePlatform = vi.hoisted(() => ({ value: null as RavenApi['platform'] | null }))
vi.mock('@/lib/backend', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/backend')>()
  return { ...real, platform: () => fakePlatform.value ?? real.platform() }
})

let backend: Awaited<ReturnType<typeof sampleLibraryBackend>>

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  backend = await sampleLibraryBackend()
  await useLibraryStore().init(backend)
})

const mountSidebar = () => mount(Sidebar, { global: { stubs: { teleport: true } } })

describe('Sidebar', () => {
  it('opens the Settings page from the labelled button at its foot', async () => {
    const w = mountSidebar()
    await w.get('button[data-action="open-settings"]').trigger('click')
    expect(useUiStore().view).toBe('settings')
  })

  it('lists folders and their feeds with unread counts', () => {
    const w = mountSidebar()
    const library = useLibraryStore()
    for (const folder of library.lib.folders) expect(w.text()).toContain(folder.name)
    expect(w.text()).toContain(library.lib.feeds[0].title)
  })

  it('switches the article list source when a feed is chosen', async () => {
    const w = mountSidebar()
    const feed = useLibraryStore().lib.feeds[0]
    await w.get(`[data-feed-id="${feed.id}"]`).trigger('click')
    expect(useUiStore().source).toEqual({ kind: 'feed', id: feed.id })
  })

  it('keeps a failing feed’s unread count beside its warning', () => {
    const w = mountSidebar()
    const failing = useLibraryStore().lib.feeds.find((f) => f.status === 'error')!
    expect(w.get(`[data-feed-id="${failing.id}"]`).text()).toMatch(/\d/)
  })

  it('counts only unread favourites, like every other count in the sidebar', async () => {
    const library = useLibraryStore()
    const favourites = (
      await backend.page({
        account: 'local',
        source: { kind: 'favourites' },
        unreadOnly: false,
        limit: 200
      })
    ).items
    const favourite = favourites[0]
    library.setRead(favourite.id, true)
    await library.settled()
    const unreadFavourites = favourites.filter((a) => !a.read && a.id !== favourite.id).length
    const w = mountSidebar()
    const row = w.findAll('button').find((b) => b.text().startsWith('Favourites'))!
    expect(row.text()).toBe(unreadFavourites ? `Favourites${unreadFavourites}` : 'Favourites')
  })

  describe('refresh status and button', () => {
    const ago = (ms: number): string => new Date(Date.now() - ms).toISOString()
    const failing = (n: number): void => {
      const library = useLibraryStore()
      library.lib = {
        ...library.lib,
        feeds: library.lib.feeds.map((f, i) => ({
          ...f,
          status: i < n ? ('error' as const) : ('ok' as const)
        }))
      }
    }
    const status = (w: ReturnType<typeof mountSidebar>): string =>
      w.get('[data-sync-status]').text()

    it('says it has not refreshed yet, and never promises a schedule it is not running', () => {
      failing(0)
      const text = status(mountSidebar())
      expect(text).toBe('Sample library · not refreshed yet')
      expect(text).not.toMatch(/every|not connected/i)
    })

    it('says manual refresh when the reader chose manual and nothing has run', () => {
      failing(0)
      useSettingsStore().state.refresh.mode = 'manual'
      expect(status(mountSidebar())).toBe('Sample library · manual refresh')
    })

    it('shows progress while a run is going, announced politely', async () => {
      failing(0)
      const refresh = useRefreshStore()
      refresh.status = { phase: 'running', done: 3, total: 12, failed: 0, lastRunAt: null }
      const w = mountSidebar()
      expect(status(w)).toBe('Refreshing feeds · 3 of 12')
      expect(w.get('[data-action="refresh"]').attributes('aria-busy')).toBe('true')
      expect(w.find('[data-action="refresh"] svg').classes()).toContain('animate-spin')
    })

    it('shows when it last updated, once a run has finished', () => {
      failing(0)
      useRefreshStore().status = {
        phase: 'idle',
        done: 4,
        total: 4,
        failed: 0,
        lastRunAt: ago(5 * 60_000)
      }
      expect(status(mountSidebar())).toBe('Updated 5 min ago')
    })

    it('counts the feeds that could not be checked and opens them in Settings', async () => {
      failing(2)
      useRefreshStore().status = {
        phase: 'idle',
        done: 4,
        total: 4,
        failed: 2,
        lastRunAt: ago(60_000)
      }
      const w = mountSidebar()
      expect(status(w)).toBe('Updated 1 min ago\u00a0· 2 feeds couldn’t be checked')
      await w.get('[data-action="show-failing"]').trigger('click')
      const ui = useUiStore()
      expect(ui.view).toBe('settings')
      expect(ui.settingsSection).toBe('feeds')
      expect(ui.feedsFilter).toBe('failing')
    })

    it('uses the singular for one feed', () => {
      failing(1)
      expect(status(mountSidebar())).toContain('1 feed couldn’t be checked')
    })

    it('Refresh feeds is enabled for Local and asks for a refresh when pressed', async () => {
      const refresh = useRefreshStore()
      const now = vi.fn(async () => {})
      await refresh.init({
        now,
        status: async () => ({ phase: 'idle', done: 0, total: 0, failed: 0, lastRunAt: null }),
        onStatus: () => () => {},
        setPrefs: async () => {}
      })
      const w = mountSidebar()
      const button = w.get('[data-action="refresh"]')
      expect(button.attributes('disabled')).toBeUndefined()
      expect(button.attributes('aria-label')).toBe('Refresh feeds')
      await button.trigger('click')
      expect(now).toHaveBeenCalledTimes(1)
    })

    it('Refresh feeds is disabled in a sync account whose service has no adapter', async () => {
      const settings = useSettingsStore()
      settings.state.accounts.push(work)
      settings.state.account = 'miniflux-1'
      const w = mountSidebar()
      await flushPromises()
      expect(w.get('[data-action="refresh"]').attributes('disabled')).toBeDefined()
    })
  })

  it('calls the library the sample library only when it holds sample feeds', async () => {
    expect(mountSidebar().get('[data-sync-status]').text()).toMatch(/^Sample library/)

    setActivePinia(createPinia())
    await useSettingsStore().init(createMemoryBackend())
    await useLibraryStore().init(
      await createMemoryLibrary({
        storage: createMemoryBackend(),
        seed: () => emptyLibrary(),
        debounceMs: 0
      })
    )
    // A real library that is still empty is the reader's own.
    expect(mountSidebar().get('[data-sync-status]').text()).toMatch(/^Your library/)
  })

  it('turns the status into a way back to a running import, and announces it', async () => {
    const importer = useOpmlImportStore()
    importer.phase = 'importing'
    importer.progress = { done: 3, total: 12, failed: 0 }
    importer.announcement = 'Importing 12 feeds.'
    const w = mountSidebar()
    await w.vm.$nextTick()
    const back = w.get('button[data-action="show-import"]')
    expect(back.text()).toContain('Importing feeds · 3 of 12')
    await back.trigger('click')
    expect(useUiStore().view).toBe('settings')
    expect(useUiStore().settingsSection).toBe('import')
    expect(w.get('[aria-live="polite"]').text()).toBe('Importing 12 feeds.')
  })
})

const work: SyncAccount = {
  id: 'miniflux-1',
  service: 'miniflux',
  name: 'Work',
  serverUrl: 'https://reader.example.com',
  username: '',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
}

describe('Sidebar failing feeds', () => {
  /** What the reader sees: the bidi isolates around filled-in values are invisible. */
  const visible = (text: string | undefined): string => (text ?? '').replace(/[\u2068\u2069]/g, '')
  const setFeed = (over: Partial<Feed>): string => {
    const library = useLibraryStore()
    const target = library.lib.feeds.find((f) => f.status === 'ok')!
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.map((f) => (f.id === target.id ? { ...f, ...over } : f))
    }
    return target.id
  }
  const warning = (w: ReturnType<typeof mountSidebar>, feedId: string): string | undefined =>
    w.get(`[data-feed-id="${feedId}"] [aria-label]`).attributes('aria-label')

  it('says in words why a feed is failing', () => {
    const id = setFeed({ status: 'error', lastError: 'http:404' })
    expect(visible(warning(mountSidebar(), id))).toBe('The site answered with HTTP 404.')
  })

  it('shows an error stored as a sentence, from before codes, as it is', () => {
    const legacy = 'Couldn’t reach example.com: the server timed out after 30 seconds.'
    const id = setFeed({ status: 'error', lastError: legacy })
    expect(warning(mountSidebar(), id)).toBe(legacy)
  })

  it('still says Paused for a paused feed', () => {
    const id = setFeed({ status: 'paused' })
    expect(warning(mountSidebar(), id)).toBe('Paused')
  })

  it('gives the sample library’s failing feed a reason in words', () => {
    const failing = useLibraryStore().lib.feeds.find((f) => f.status === 'error')!
    expect(warning(mountSidebar(), failing.id)).toBe('The site took too long to respond.')
  })
})

describe('Sidebar accounts', () => {
  it('keeps the plain Raven name while Local is the only account', () => {
    const w = mountSidebar()
    expect(w.find('[data-account-switcher]').exists()).toBe(false)
    expect(w.text()).toContain('Raven')
  })

  it('switches accounts from the top of the sidebar', async () => {
    useSettingsStore().state.accounts.push(work)
    const ui = useUiStore()
    ui.selectSource({ kind: 'folder', id: useLibraryStore().lib.folders[0].id })
    const w = mount(Sidebar, { attachTo: document.body })
    await flushPromises()
    const trigger = w.get('[data-account-switcher]')
    expect(trigger.text()).toContain('Local')
    await trigger.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const local = document.querySelector<HTMLElement>('[data-account-option="local"]')!
    expect(local.getAttribute('role')).toBe('menuitemradio')
    expect(local.getAttribute('aria-checked')).toBe('true')
    expect(local.textContent).toMatch(/\d+ unread/)
    const item = document.querySelector<HTMLElement>('[data-account-option="miniflux-1"]')!
    expect(item.textContent).toContain('Work')
    expect(item.getAttribute('aria-checked')).toBe('false')
    item.click()
    await flushPromises()
    expect(useSettingsStore().state.account).toBe('miniflux-1')
    expect(ui.source).toEqual({ kind: 'all' })
    expect(w.get('[data-account-switcher]').text()).toContain('Work')
    // An unconnected account is never contacted, not even for its favicon.
    expect(w.get('[data-account-switcher]').find('img').exists()).toBe(false)
    w.unmount()
    document.body.innerHTML = ''
  })

  it('says what the open account is doing, and keeps feeds from being added where sync is off', async () => {
    const settings = useSettingsStore()
    settings.state.accounts.push(work)
    settings.state.account = 'miniflux-1'
    const w = mountSidebar()
    await flushPromises()
    expect(w.get('[data-sync-status]').text()).toBe('Work · sync isn’t available for Miniflux yet')
    const add = w.get('[data-action="add-feed"]')
    expect(add.attributes('aria-disabled')).toBe('true')
    await add.trigger('click')
    expect(useUiStore().addFeedOpen).toBe(false)
    expect(w.text()).not.toContain('Folders')
  })

  it('says an import is going to Local while a sync account is open', async () => {
    const settings = useSettingsStore()
    settings.state.accounts.push(work)
    settings.state.account = 'miniflux-1'
    const importer = useOpmlImportStore()
    importer.phase = 'importing'
    importer.progress = { done: 0, total: 3, failed: 0 }
    const w = mountSidebar()
    await flushPromises()
    expect(w.get('[data-action="show-import"]').text()).toContain('Importing into Local · 0 of 3')
  })
})

describe('Sidebar sync account foot', () => {
  const feedbin: SyncAccount = {
    id: 'feedbin-1',
    service: 'feedbin',
    name: 'Feedbin',
    serverUrl: 'https://api.feedbin.com',
    username: 'a@example.com',
    hasSecret: true,
    addedAt: '2026-11-29T10:00:00Z'
  }
  const open = async (
    status?: Partial<AccountSyncStatus>
  ): Promise<ReturnType<typeof mountSidebar>> => {
    const settings = useSettingsStore()
    settings.state.accounts.push(feedbin)
    settings.state.account = 'feedbin-1'
    if (status) {
      useSyncStore().statuses = {
        'feedbin-1': {
          accountId: 'feedbin-1',
          phase: 'idle',
          lastSyncAt: null,
          error: null,
          pending: 0,
          waitingEdits: 0,
          refusedEdits: 0,
          canManage: true,
          ...status
        }
      }
    }
    const w = mountSidebar()
    await flushPromises()
    return w
  }
  const foot = (w: ReturnType<typeof mountSidebar>): string => w.get('[data-sync-status]').text()

  it('says it has not synced yet before the first sync', async () => {
    expect(foot(await open())).toBe('Feedbin · not synced yet')
  })

  it('shows syncing, and a spinning Refresh', async () => {
    const w = await open({ phase: 'syncing' })
    expect(foot(w)).toBe('Feedbin · syncing…')
    expect(w.get('[data-action="refresh"]').attributes('aria-busy')).toBe('true')
  })

  it('shows when it last synced', async () => {
    const w = await open({
      phase: 'synced',
      lastSyncAt: new Date(Date.now() - 5 * 60_000).toISOString()
    })
    expect(foot(w)).toBe('Feedbin · synced 5 min ago')
  })

  it('names the problem when a sync failed and links to the account settings', async () => {
    const w = await open({ phase: 'failed', error: { code: 'timeout' } })
    expect(foot(w)).toContain('Couldn’t sync Feedbin. The site took too long to respond.')
    await w.get('[data-action="sync-settings"]').trigger('click')
    expect(useUiStore().view).toBe('settings')
    expect(useUiStore().settingsSection).toBe('sync')
  })

  it('asks to sign in again, with the same link', async () => {
    const w = await open({ phase: 'needs-sign-in' })
    expect(foot(w)).toContain('Feedbin needs you to sign in again.')
    expect(w.find('[data-action="sync-settings"]').exists()).toBe(true)
  })

  it('opens Add feed for a Feedbin account whose feeds have been read', async () => {
    const add = (await open({ phase: 'synced' })).get('[data-action="add-feed"]')
    expect(add.attributes('aria-disabled')).toBeUndefined()
    await add.trigger('click')
    expect(useUiStore().addFeedOpen).toBe(true)
  })

  it('syncs the account from Refresh, and keeps Add feed off until its feeds are read', async () => {
    const w = await open()
    const syncNow = vi.spyOn(useSyncStore(), 'syncNow').mockResolvedValue()
    const button = w.get('[data-action="refresh"]')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.attributes('aria-label')).toBe('Sync Feedbin')
    await button.trigger('click')
    expect(syncNow).toHaveBeenCalledWith('feedbin-1')
    const add = w.get('[data-action="add-feed"]')
    expect(add.attributes('aria-disabled')).toBe('true')
    await add.trigger('click')
    expect(useUiStore().addFeedOpen).toBe(false)
  })

  describe('the folder menu', () => {
    const itemsOf = async (accountId?: string): Promise<string[]> => {
      const library = useLibraryStore()
      const folder = library.lib.folders[0]
      if (accountId) {
        const settings = useSettingsStore()
        settings.state.accounts.push(feedbin)
        settings.state.account = accountId
        folder.accountId = accountId
      }
      const w = mount(Sidebar, { attachTo: document.body })
      await flushPromises()
      await w.get(`[aria-label="${folder.name} options"]`).trigger('keydown', { key: 'Enter' })
      await flushPromises()
      const items = [...document.querySelectorAll('[role="menuitem"]')].map((el) =>
        el.textContent!.trim()
      )
      w.unmount()
      document.body.innerHTML = ''
      return items
    }

    it('offers Rename and Delete in Local', async () => {
      expect(await itemsOf()).toEqual(['Mark all as read', 'Rename…', 'Delete folder…'])
    })

    it('leaves them out in a synced account until its feeds are read', async () => {
      expect(await itemsOf('feedbin-1')).toEqual(['Mark all as read'])
    })
  })
})

describe('Sidebar update line', () => {
  const status = (phase: UpdatePhase, over: Partial<UpdateStatus> = {}): UpdateStatus =>
    ({ ...phase, current: '2.0.0', mode: 'auto', kind: 'mac', ...over }) as UpdateStatus

  let emit: (s: UpdateStatus) => void = () => {}
  let bridge: Record<'install' | 'openReleasePage', ReturnType<typeof vi.fn>>

  async function withUpdate(initial: UpdateStatus) {
    const fake = {
      status: vi.fn(async () => initial),
      check: vi.fn(async () => undefined),
      install: vi.fn(async () => undefined),
      setPrefs: vi.fn(async () => undefined),
      openReleasePage: vi.fn(async () => undefined),
      onStatus: vi.fn((cb: (s: UpdateStatus) => void) => {
        emit = cb
        return () => undefined
      })
    }
    bridge = fake
    setBridge({ update: fake as never })
    await useUpdateStore().init()
    const w = mountSidebar()
    await flushPromises()
    return w
  }

  afterEach(() => {
    resetBridge()
  })

  const line = (w: ReturnType<typeof mountSidebar>) => w.find('[data-update-line]')

  it('offers to restart into a downloaded update, above the status line', async () => {
    const w = await withUpdate(status({ phase: 'ready', version: '2.1.0' }))
    expect(line(w).text().replace(/\s+/g, ' ')).toBe('Version 2.1.0 is ready · Restart to update')
    const footer = w.get('footer').element
    const order = [...footer.querySelectorAll('[data-update-line], [data-sync-status]')]
    expect(order[0].hasAttribute('data-update-line')).toBe(true)
    await w.get('[data-action="sidebar-restart-to-update"]').trigger('click')
    expect(bridge.install).toHaveBeenCalled()
  })

  it('links a version it can’t install to the release page', async () => {
    const w = await withUpdate(
      status({ phase: 'available', version: '2.1.0' }, { mode: 'notify', kind: 'deb' })
    )
    expect(line(w).text().replace(/\s+/g, ' ')).toBe('Version 2.1.0 is available · Download')
    await w.get('[data-action="sidebar-download-update"]').trigger('click')
    expect(bridge.openReleasePage).toHaveBeenCalled()
  })

  it.each<UpdatePhase>([
    { phase: 'idle', lastCheckedAt: '2026-12-06T11:00:00Z' },
    { phase: 'checking', lastCheckedAt: null },
    { phase: 'downloading', version: '2.1.0', percent: 40 },
    { phase: 'error', error: { code: 'network' }, lastCheckedAt: null },
    { phase: 'disabled', reason: 'dev' }
  ])('stays out of the way while $phase', async (phase) => {
    const w = await withUpdate(status(phase))
    expect(line(w).exists()).toBe(false)
  })

  it('shows no update line for a Microsoft Store install', async () => {
    const w = await withUpdate(
      status({ phase: 'disabled', reason: 'dev' }, { mode: 'none', kind: 'store' })
    )
    expect(line(w).exists()).toBe(false)
  })

  it('holds off restarting while an OPML import runs', async () => {
    const w = await withUpdate(status({ phase: 'ready', version: '2.1.0' }))
    useOpmlImportStore().phase = 'importing'
    await flushPromises()
    const restart = w.get('[data-action="sidebar-restart-to-update"]')
    expect(restart.attributes('disabled')).toBeDefined()
    await restart.trigger('click')
    expect(bridge.install).not.toHaveBeenCalled()
  })

  it('announces a new version once, politely', async () => {
    const w = await withUpdate(status({ phase: 'checking', lastCheckedAt: null }))
    const live = () => w.get('[data-update-announcement]')
    expect(live().attributes('aria-live')).toBe('polite')
    expect(live().text()).toBe('')
    emit(status({ phase: 'available', version: '2.1.0' }, { mode: 'notify', kind: 'deb' }))
    await flushPromises()
    expect(live().text()).toBe('Version 2.1.0 is available.')
    // A notify-mode re-check reports the same version again: nothing new to announce.
    emit(status({ phase: 'checking', lastCheckedAt: null }, { mode: 'notify', kind: 'deb' }))
    emit(status({ phase: 'available', version: '2.1.0' }, { mode: 'notify', kind: 'deb' }))
    await flushPromises()
    expect(live().text()).toBe('Version 2.1.0 is available.')
    emit(status({ phase: 'available', version: '2.2.0' }, { mode: 'notify', kind: 'deb' }))
    await flushPromises()
    expect(live().text()).toBe('Version 2.2.0 is available.')
  })
})

describe('Sidebar while Focus hides it', () => {
  it('puts the list back at the same scroll position after a Focus round trip', async () => {
    const w = mountSidebar()
    const nav = w.get<HTMLElement>('nav').element
    // jsdom does no scrolling, so the scroll position is stubbed on the element itself.
    let top = 0
    Object.defineProperty(nav, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v
      }
    })
    top = 1200
    const ui = useUiStore()
    ui.selectedId = 'any-article'
    ui.focus = true
    await flushPromises()
    // Chromium resets the scroll position of a `display: none` element.
    top = 0
    ui.focus = false
    await flushPromises()
    expect(top).toBe(1200)
  })

  it('records the scroll position before a parent’s render hides it', async () => {
    // AppShell's render job runs before this component's `pre` watchers (lower uid), so a hide
    // bound in a parent's template is already applied by then. Only a sync capture sees the
    // position the reader left.
    const ui = useUiStore()
    const Host = defineComponent({
      setup: () => () =>
        h('div', { style: { display: ui.focus ? 'none' : undefined } }, [h(Sidebar)])
    })
    const w = mount(Host, { global: { stubs: { teleport: true } } })
    const nav = w.get<HTMLElement>('nav').element
    // Chromium reads 0 from a scroller under a `display: none` ancestor.
    const hidden = (): boolean => {
      for (let el: HTMLElement | null = nav; el; el = el.parentElement)
        if (el.style.display === 'none') return true
      return false
    }
    let top = 1200
    Object.defineProperty(nav, 'scrollTop', {
      configurable: true,
      get: () => (hidden() ? 0 : top),
      set: (v: number) => {
        top = v
      }
    })
    ui.selectedId = 'any-article'
    ui.focus = true
    await flushPromises()
    expect(hidden()).toBe(true)
    // …and loses the position it had once shown again.
    top = 0
    ui.focus = false
    await flushPromises()
    expect(hidden()).toBe(false)
    expect(top).toBe(1200)
  })
})

describe('Sidebar window-controls band', () => {
  afterEach(() => {
    fakePlatform.value = null
    resetI18nForTests()
  })

  // The macOS traffic lights sit at the physical top-left: over the sidebar in left to right only.
  // Windows' caption buttons sit at the physical top-right: over it in right to left only.
  const expected = (c: (typeof WINDOW_CASES)[number]): string | null => {
    if (c.platform === 'darwin' && c.dir === 'ltr') return '38px'
    if (c.platform === 'win32' && c.dir === 'rtl') return WIN32_BAND
    return null
  }

  it.each(WINDOW_CASES)('$platform $dir, Focus $focus', async (c) => {
    fakePlatform.value = c.platform
    if (c.dir === 'rtl') await setSessionLanguage('ar')
    useUiStore().focus = c.focus
    const w = mountSidebar()
    const aside = w.get('aside').element
    expect(bandHeight(aside)).toBe(expected(c))
    // Without the band, the brand row keeps a small gap from the window's top edge instead.
    const brandRow = aside.querySelector(':scope > .h-11')!
    expect(brandRow.classList.contains('mt-2')).toBe(expected(c) === null)
  })
})
