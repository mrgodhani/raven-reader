import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchResult } from '@shared/types'
import { ATOM, RSS } from '@/lib/__fixtures__/feeds'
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
  ;(window as unknown as { api: unknown }).api = { platform: 'darwin', fetchText }
  await useSettingsStore().init(createMemoryBackend())
  backend = await sampleLibraryBackend()
  await useLibraryStore().init(backend)
  useUiStore().addFeedOpen = true
})

afterEach(() => {
  document.body.innerHTML = ''
})

async function search(address: string) {
  const w = mount(AddFeedDialog, { attachTo: document.body })
  await flushPromises()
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
})
