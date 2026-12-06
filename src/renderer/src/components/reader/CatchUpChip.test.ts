import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Feed } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import CatchUpChip from './CatchUpChip.vue'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
})

let feed: Feed
let articleId: string
const LONG = 'A very long article title that goes on well past the width a chip may take up'

beforeEach(async () => {
  document.body.innerHTML = ''
  // reka-ui measures an open tooltip; jsdom has no ResizeObserver.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  const library = useLibraryStore()
  await library.init(await sampleLibraryBackend())
  const [row] = (
    await library.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 1 })
  ).items
  articleId = row.id
  feed = library.feedsById.get(row.feedId)!
  library.noteFlags([{ id: articleId, read: false, favourite: false }])
})

const mountChip = (over: Partial<{ title: string; missing: boolean; feedId: string }> = {}) =>
  mount(CatchUpChip, {
    props: {
      item: {
        n: 1,
        id: articleId,
        feedId: over.feedId ?? feed.id,
        title: over.title ?? LONG,
        missing: over.missing ?? false
      }
    },
    attachTo: document.body
  })

const titleOf = (w: ReturnType<typeof mountChip>) => w.get('[data-chip-title]')

describe('CatchUpChip', () => {
  it('is a button named by the full article title, with the feed’s 14px icon', () => {
    const w = mountChip()
    const button = w.get('button')
    expect(button.attributes('type')).toBe('button')
    // The name comes from the content: the title, with the feed icon hidden from it.
    expect(button.attributes('aria-label')).toBeUndefined()
    expect(titleOf(w).text()).toBe(LONG)
    const icon = button.get('span[aria-hidden="true"]')
    expect(icon.attributes('style')).toContain('width: 14px')
    expect(button.findAll('span:not([aria-hidden="true"])').map((s) => s.text())).toEqual([LONG])
  })

  it('has the chip’s shape: 22px, 12px type, the Muted ground, a hairline and 6px corners', () => {
    const classes = mountChip().get('button').classes()
    for (const c of [
      'h-[22px]',
      'text-[12px]',
      'bg-muted',
      'border',
      'border-border',
      'rounded-md'
    ])
      expect(classes).toContain(c)
    // The One Blue Rule: blue only for the focus ring.
    expect(classes.filter((c) => /(blue|primary|link|unread)/.test(c))).toEqual([])
  })

  it('cuts a long title at its logical end, in its own direction, with a tooltip only when cut', async () => {
    const w = mountChip()
    const title = titleOf(w)
    expect(title.attributes('dir')).toBe('auto')
    expect(title.classes()).toContain('truncate')
    // Cut only when the row can't hold it: a chip is the evidence, so no fixed character cap.
    expect(title.classes().some((c) => /^max-w-\[\d+ch\]$/.test(c))).toBe(false)
    expect(w.get('button').classes()).toContain('max-w-full')
    const el = title.element as HTMLElement
    Object.defineProperty(el, 'clientWidth', { configurable: true, value: 100 })
    Object.defineProperty(el, 'scrollWidth', { configurable: true, value: 100 })
    await title.trigger('mouseenter')
    expect(el.hasAttribute('title')).toBe(false)
    Object.defineProperty(el, 'scrollWidth', { configurable: true, value: 300 })
    await title.trigger('mouseenter')
    expect(el.getAttribute('title')).toBe(LONG)
  })

  it('sets an unread title at 500 in Ink and a read one at 400 in Muted Ink', async () => {
    const w = mountChip()
    expect(titleOf(w).classes()).toEqual(expect.arrayContaining(['font-medium', 'text-foreground']))
    useLibraryStore().setRead(articleId, true)
    await flushPromises()
    expect(titleOf(w).classes()).toEqual(
      expect.arrayContaining(['font-normal', 'text-muted-foreground'])
    )
    expect(titleOf(w).classes()).not.toContain('font-medium')
  })

  it('emits open when pressed', async () => {
    const w = mountChip()
    await w.get('button').trigger('click')
    expect(w.emitted('open')).toHaveLength(1)
  })

  it('takes a tone on hover', () => {
    expect(mountChip().get('button').classes()).toContain('hover:bg-accent')
  })

  describe('an article no longer in the library', () => {
    it('is disabled at half opacity, stays focusable and does nothing when pressed', async () => {
      const w = mountChip({ missing: true })
      const button = w.get('button')
      expect(button.attributes('aria-disabled')).toBe('true')
      expect(button.attributes('disabled')).toBeUndefined()
      expect(button.classes()).toContain('opacity-50')
      expect(button.classes()).not.toContain('hover:bg-accent')
      await button.trigger('click')
      expect(w.emitted('open')).toBeUndefined()
    })

    it('says why in its tooltip', async () => {
      const w = mountChip({ missing: true })
      await w.get('button').trigger('focus')
      await flushPromises()
      const tip = document.querySelector('[role="tooltip"]')
      expect(tip?.textContent).toContain('This article is no longer in your library')
    })
  })

  it('has no tooltip when the article is still there', async () => {
    const w = mountChip()
    await w.get('button').trigger('focus')
    await flushPromises()
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
  })

  it('still renders, with a plain tile, when its feed has been removed', () => {
    const w = mountChip({ feedId: 'gone' })
    expect(w.get('button').text()).toBe(LONG)
    expect(w.get('button span[aria-hidden="true"]').classes()).toContain('size-3.5')
  })
})
