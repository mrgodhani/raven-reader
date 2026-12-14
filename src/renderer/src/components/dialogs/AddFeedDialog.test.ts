import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchResult } from '@shared/types'
import { initI18n, resetI18nForTests, useI18n } from '@/composables/useI18n'
import { ATOM, RSS } from '@/lib/__fixtures__/feeds'
import { setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import AddFeedDialog from './AddFeedDialog.vue'

const PAGE = `<html><head><title>Vox</title>
<link rel="alternate" type="application/rss+xml" title="Vox - All" href="/rss/index.xml">
<link rel="alternate" type="application/atom+xml" title="Vox - Politics" href="/rss/politics.xml">
</head></html>`

const routes: Record<string, { body: string; type: string }> = {
  'https://vox.example/': { body: PAGE, type: 'text/html' },
  'https://vox.example/rss/index.xml': { body: RSS, type: 'application/rss+xml' },
  'https://vox.example/rss/politics.xml': { body: ATOM, type: 'application/atom+xml' }
}

const fetchText = vi.fn(async (url: string): Promise<FetchResult> => {
  const r = routes[url]
  return r
    ? { ok: true, status: 200, url, contentType: r.type, body: r.body }
    : { ok: false, status: 404, url, contentType: '', body: '' }
})

let backend: Awaited<ReturnType<typeof sampleLibraryBackend>>

beforeEach(async () => {
  setActivePinia(createPinia())
  ;(window as unknown as { api: unknown }).api = { platform: 'darwin' }
  setBridge({ net: { fetchText } })
  await useSettingsStore().init(createMemoryBackend())
  backend = await sampleLibraryBackend()
  await useLibraryStore().init(backend)
  useUiStore().addFeedOpen = true
})

afterEach(() => {
  document.body.innerHTML = ''
  resetI18nForTests()
})

async function search(address: string, whileOpen?: () => Promise<void>) {
  const w = mount(AddFeedDialog, { attachTo: document.body })
  await flushPromises()
  await whileOpen?.()
  const input = document.querySelector<HTMLInputElement>('#feed-url')!
  input.value = address
  input.dispatchEvent(new Event('input'))
  await flushPromises() // the Input component syncs v-model on the next tick, as after a real keystroke
  document
    .querySelector<HTMLFormElement>('[data-step="address"]')!
    .dispatchEvent(new Event('submit'))
  await vi.waitFor(() =>
    expect(document.querySelector('[data-step="choose"], [role="alert"]')).not.toBeNull()
  )
  return w
}

describe('AddFeedDialog discovery', () => {
  it('lists the feeds found on a site, with the first one chosen', async () => {
    const w = await search('vox.example')
    const options = [...document.querySelectorAll('[data-feed-option]')]
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining('Example News'),
      expect.stringContaining('Atom Blog')
    ])
    expect(document.body.textContent).toContain('Subscribe to 1 feed')
    w.unmount()
  })

  it('subscribes to every chosen feed and imports its articles', async () => {
    const w = await search('vox.example')
    const second = document.querySelectorAll<HTMLElement>(
      '[data-feed-option] button[role="checkbox"]'
    )[1]
    second.click()
    await flushPromises()
    expect(document.body.textContent).toContain('Subscribe to 2 feeds')
    document.querySelector<HTMLButtonElement>('[data-action="subscribe"]')!.click()
    await flushPromises()
    const library = useLibraryStore()
    const added = library.lib.feeds.filter((f) => f.url.startsWith('https://vox.example/'))
    expect(added.map((f) => f.title).sort()).toEqual(['Atom Blog', 'Example News'])
    await library.settled()
    const imported = await Promise.all(
      added.map((f) =>
        backend.page({
          account: 'local',
          source: { kind: 'feed', id: f.id },
          unreadOnly: false,
          limit: 50
        })
      )
    )
    expect(imported.flatMap((p) => p.items)).toHaveLength(3)
    expect(useUiStore().addFeedOpen).toBe(false)
    w.unmount()
  })

  it('explains when a site has no feeds', async () => {
    routes['https://plain.example/'] = {
      body: '<html><head><title>Plain</title></head></html>',
      type: 'text/html'
    }
    const w = await search('plain.example')
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(
      /No feeds found on plain\.example/
    )
    w.unmount()
  })

  it('explains when a site has a feed that cannot be read', async () => {
    routes['https://broken.example/'] = {
      body: '<html><head><title>Broken</title><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head></html>',
      type: 'text/html'
    }
    routes['https://broken.example/feed.xml'] = { body: 'garbage', type: 'application/rss+xml' }
    const w = await search('broken.example')
    const alert = document.querySelector('[role="alert"]')?.textContent
    expect(alert).toContain('broken.example has a feed, but Raven couldn’t read it.')
    expect(alert).toContain('The feed may be broken. Try again later, or tell the site.')
    w.unmount()
  })
})

describe('AddFeedDialog layout', () => {
  it('lets long translations wrap instead of overflowing the dialog', async () => {
    await search('https://vox.example/')
    const content = document.querySelector('[data-slot="dialog-content"]')!
    expect(content.className).toContain('grid-cols-1')
    const form = document.querySelector('[data-step="choose"]')!
    expect(form.className).toContain('min-w-0')
    expect(form.className).toContain('grid-cols-1')
    const row = document.querySelector('[data-step="choose"] label, [data-step="choose"] [for]')
    expect(row?.parentElement?.className).toContain('flex-wrap')
  })
})

describe('AddFeedDialog unreachable', () => {
  const unreachable = (error: FetchResult['error']) =>
    fetchText.mockImplementation(async (url: string) => ({
      ok: false,
      status: 0,
      url,
      contentType: '',
      body: '',
      error
    }))

  afterEach(() => {
    fetchText.mockReset()
  })

  it('says why the site couldn’t be reached, in words, not as a code', async () => {
    unreachable({ code: 'timeout' })
    const w = await search('slow.example')
    const alert = document.querySelector('[role="alert"]')?.textContent ?? ''
    expect(alert).toContain('Couldn’t reach slow.example. Check the address and your connection.')
    expect(alert).toContain('The site took too long to respond.')
    expect(alert).not.toContain('timeout')
    w.unmount()
  })

  it('doesn’t repeat itself when the site simply couldn’t be reached', async () => {
    unreachable({ code: 'network' })
    const w = await search('gone.example')
    const lines = [...document.querySelectorAll('#feed-url-error p')].map((p) => p.textContent)
    expect(lines).toEqual(['Couldn’t reach gone.example. Check the address and your connection.'])
    w.unmount()
  })
})

describe('AddFeedDialog already following', () => {
  it('recognises a followed feed even when it was added over another scheme', async () => {
    const library = useLibraryStore()
    library.addFeed({ url: 'http://www.vox.example/rss/index.xml/', folderId: null })
    const w = await search('vox.example')
    const options = [...document.querySelectorAll('[data-feed-option]')]
    expect(options[0].textContent).toContain('Following')
    expect(options[1].textContent).not.toContain('Following')
    w.unmount()
  })
})

describe('AddFeedDialog folder order', () => {
  it('lists folders in the interface language order and re-sorts when it changes', async () => {
    const NAMES = ['张', '李', '王']
    const library = useLibraryStore()
    for (const name of NAMES) expect(library.addFolder(name)).toMatchObject({ ok: true })
    await library.settled()
    await initI18n(['en'])
    const w = await search('vox.example')
    const order = (): string[] =>
      [...document.querySelectorAll('[role="option"]')].flatMap((el) =>
        NAMES.filter((name) => (el.textContent ?? '').includes(name))
      )
    // jsdom has no pointer capture, which the Select's trigger calls when it opens.
    HTMLElement.prototype.hasPointerCapture ??= () => false
    const trigger = document.querySelector<HTMLElement>('[aria-label="Folder"]')!
    trigger.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerType: 'mouse' }))
    await flushPromises()
    expect(order()).toEqual(['张', '李', '王'])

    useSettingsStore().state.language = 'zh-CN'
    await vi.waitFor(() => expect(useI18n().uiLocale.value).toBe('zh-CN'))
    await flushPromises()
    expect(order()).toEqual(['李', '王', '张'])
    w.unmount()
  })
})

describe('AddFeedDialog folder', () => {
  const folderButton = (): HTMLButtonElement | null =>
    document.querySelector<HTMLButtonElement>('[data-action="new-folder"]')
  const nameInput = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('#new-folder-name')

  async function type(el: HTMLInputElement, value: string): Promise<void> {
    el.value = value
    el.dispatchEvent(new Event('input'))
    await flushPromises()
  }

  async function createFolder(name: string): Promise<void> {
    folderButton()!.click()
    await flushPromises()
    await type(nameInput()!, name)
    document.querySelector<HTMLButtonElement>('[data-action="create-folder"]')!.click()
    await flushPromises()
  }

  it('files the feed in the folder being viewed', async () => {
    const library = useLibraryStore()
    const folder = library.folders[0]
    const ui = useUiStore()
    // The dialog picks the viewed folder when it opens, so reopen it after choosing the source.
    const w = await search('vox.example', async () => {
      ui.addFeedOpen = false
      ui.selectSource({ kind: 'folder', id: folder.id })
      await flushPromises()
      ui.addFeedOpen = true
      await flushPromises()
    })
    document.querySelector<HTMLButtonElement>('[data-action="subscribe"]')!.click()
    await flushPromises()
    const added = library.lib.feeds.find((f) => f.url === 'https://vox.example/rss/index.xml')
    expect(added?.folderId).toBe(folder.id)
    w.unmount()
  })

  it('leaves the feed unfiled when no folder is chosen', async () => {
    useUiStore().selectSource({ kind: 'all' })
    const w = await search('vox.example')
    document.querySelector<HTMLButtonElement>('[data-action="subscribe"]')!.click()
    await flushPromises()
    const added = useLibraryStore().lib.feeds.find(
      (f) => f.url === 'https://vox.example/rss/index.xml'
    )
    expect(added?.folderId).toBeNull()
    w.unmount()
  })

  it('creates a folder inline, selects it and files the feed there', async () => {
    useUiStore().selectSource({ kind: 'all' })
    const w = await search('vox.example')
    expect(nameInput()).toBeNull()
    await createFolder('  Podcasts to try ')
    const library = useLibraryStore()
    const made = library.lib.folders.find((f) => f.name === 'Podcasts to try')
    expect(made).toBeDefined()
    expect(nameInput()).toBeNull()
    expect(document.querySelector('[aria-label="Folder"]')?.textContent).toContain(
      'Podcasts to try'
    )
    document.querySelector<HTMLButtonElement>('[data-action="subscribe"]')!.click()
    await flushPromises()
    const added = library.lib.feeds.find((f) => f.url === 'https://vox.example/rss/index.xml')
    expect(added?.folderId).toBe(made!.id)
    w.unmount()
  })

  it('asks for a name when it is blank or already used, and cancelling changes nothing', async () => {
    const library = useLibraryStore()
    const taken = library.folders[0].name
    const before = library.lib.folders.length
    const w = await search('vox.example')
    await createFolder('   ')
    expect(document.querySelector('#new-folder-error')?.textContent).toBe('Give the folder a name.')
    await type(nameInput()!, taken.toUpperCase())
    document.querySelector<HTMLButtonElement>('[data-action="create-folder"]')!.click()
    await flushPromises()
    expect(document.querySelector('#new-folder-error')?.textContent).toBe(
      'You already have a folder with that name.'
    )
    document.querySelector<HTMLButtonElement>('[data-action="cancel-folder"]')!.click()
    await flushPromises()
    expect(nameInput()).toBeNull()
    expect(library.lib.folders).toHaveLength(before)
    expect(useUiStore().addFeedOpen).toBe(true)
    w.unmount()
  })

  it('creates the folder on Enter without subscribing', async () => {
    const w = await search('vox.example')
    folderButton()!.click()
    await flushPromises()
    await type(nameInput()!, 'Quick')
    nameInput()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    expect(useLibraryStore().lib.folders.some((f) => f.name === 'Quick')).toBe(true)
    expect(useUiStore().addFeedOpen).toBe(true)
    w.unmount()
  })
})
