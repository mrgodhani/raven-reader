import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Article } from '@shared/types'
import { setSessionLanguage } from '@/composables/useI18n'
import { setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useAiStore } from '@/stores/ai'
import { useAiSummaryStore } from '@/stores/aiSummary'
import { useLibraryStore } from '@/stores/library'
import { useNarrationStore } from '@/stores/narration'
import { useSettingsStore } from '@/stores/settings'
import { useFullArticleStore } from '@/stores/fullArticle'
import ReaderToolbar from './ReaderToolbar.vue'

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))
vi.mock('vue-sonner', () => ({ toast }))
vi.mock('@/lib/fullArticle', () => ({ fetchFullArticle: () => new Promise(() => {}) }))

let article: Article
let mediaArticle: Article
const openExternal = vi.fn().mockResolvedValue(true)

const mounted: VueWrapper[] = []
let observed: (() => void) | undefined
class FakeResizeObserver {
  constructor(callback: () => void) {
    observed = callback
  }
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}

beforeEach(async () => {
  observed = undefined
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  setActivePinia(createPinia())
  ;(window as unknown as { api: unknown }).api = { platform: 'linux' }
  setBridge({
    shell: { openExternal, share: vi.fn().mockResolvedValue('unsupported') },
    store: createMemoryBackend(),
    secrets: { set: vi.fn(), has: vi.fn(), delete: vi.fn() }
  })
  await useSettingsStore().init(createMemoryBackend())
  const library = useLibraryStore()
  const backend = await sampleLibraryBackend()
  await library.init(backend)
  const rows = (
    await backend.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 200 })
  ).items
  article = (await library.getArticle(rows[0].id))!
  mediaArticle = (await library.getArticle(rows.find((a) => a.media)!.id))!
  openExternal.mockClear()
})

afterEach(async () => {
  for (const w of mounted.splice(0)) w.unmount()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  await setSessionLanguage('en')
})

/**
 * jsdom has no layout, so stand in for it: the content is as wide as what is rendered right now
 * (labels, icons, the overflow button) plus a bump for a longer language, and the bar is `room` wide.
 */
function stubLayout(w: VueWrapper, room: { value: number }, extra = () => 0): void {
  const el = w.element as HTMLElement
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => room.value })
  Object.defineProperty(el, 'scrollWidth', {
    configurable: true,
    get: () => {
      const open = el.querySelector('[data-action="open-original"]')
      const more = el.querySelector('[data-action="more-actions"]')
      const base = more ? 400 : open && open.textContent?.trim() ? 600 : 500
      return Math.max(base + extra(), room.value)
    }
  })
}

async function mountFitted(
  room: { value: number },
  props: { article: Article } = { article },
  extra = () => 0
): Promise<VueWrapper> {
  const w = mount(ReaderToolbar, {
    props,
    attachTo: document.body
  })
  mounted.push(w)
  stubLayout(w, room, extra)
  observed?.()
  await flushPromises()
  return w
}

const labelled = (w: VueWrapper, action: string) => w.find(`[data-action="${action}"]`)

describe('ReaderToolbar fits its own width', () => {
  it.each([700, 550, 450])('keeps the Focus button on the bar at room %i', async (value) => {
    const w = await mountFitted({ value })
    expect(w.find('[data-action="focus"]').exists()).toBe(true)
    const menu = w.find('[data-action="more-actions"]')
    if (menu.exists()) expect(menu.element.querySelector('[data-action="focus"]')).toBeNull()
    expect(w.get('[data-action="focus"]').element.closest('[role="menu"]')).toBeNull()
  })

  it('keeps the full labels while they fit', async () => {
    const w = await mountFitted({ value: 700 })
    expect(labelled(w, 'open-original').text()).toBe('Open in browser')
    expect(labelled(w, 'full-article').text()).toBe('Full article')
    expect(w.find('[data-action="more-actions"]').exists()).toBe(false)
  })

  it('drops the labels to icon-only buttons that keep their names and tooltips', async () => {
    const w = await mountFitted({ value: 550 })
    for (const action of ['full-article', 'open-original']) {
      const b = labelled(w, action)
      expect(b.text()).toBe('')
      expect(b.classes()).toContain('size-8')
      expect(b.attributes('data-state')).toBe('closed')
    }
    expect(labelled(w, 'full-article').attributes('aria-label')).toBe('Full article')
    expect(labelled(w, 'open-original').attributes('aria-label')).toBe('Open in browser')
    const share = w.get('button[aria-label="Share"]')
    expect(share.text()).toBe('')
    expect(share.classes()).toContain('size-8')
    expect(w.find('[data-action="more-actions"]').exists()).toBe(false)
    expect(w.find('button[data-action="favourite"]').exists()).toBe(true)
    expect(w.get('button[data-action="bionic"]').text()).toContain('Bionic')
  })

  it('moves Full article and Open in browser into a More actions menu when icons are not enough', async () => {
    const w = await mountFitted({ value: 450 })
    expect(labelled(w, 'open-original').exists()).toBe(false)
    expect(labelled(w, 'full-article').exists()).toBe(false)
    expect(w.find('button[aria-label="Share"]').exists()).toBe(true)
    const more = w.get('[data-action="more-actions"]')
    expect(more.attributes('aria-label')).toBe('More actions')
    expect(more.classes()).toContain('size-8')
  })

  async function openMenu(w: VueWrapper): Promise<void> {
    await w.get('[data-action="more-actions"]').trigger('click')
    await flushPromises()
  }
  const item = (action: string) =>
    document.querySelector<HTMLElement>(`[role^="menuitem"][data-action="${action}"]`)

  it('offers both actions in the menu and runs them like the buttons', async () => {
    const w = await mountFitted({ value: 450 })
    await openMenu(w)
    expect(item('full-article')?.textContent).toContain('Full article')
    expect(item('open-original')?.textContent).toContain('Open in browser')
    item('open-original')!.click()
    await flushPromises()
    expect(openExternal).toHaveBeenCalledWith(article.url)
  })

  it('runs the full-article toggle from the menu', async () => {
    const w = await mountFitted({ value: 450 })
    await openMenu(w)
    item('full-article')!.click()
    await flushPromises()
    // The same toggle the button runs: an article with saved text switches to feed text.
    const store = useFullArticleStore()
    const started = store.stateFor(article.id) === 'loading'
    expect(started || !store.showingFull(article)).toBe(true)
    expect(item('full-article')).toBeNull()
  })

  it('shows Full article in the menu as a checkbox item with its on state', async () => {
    const w = await mountFitted(
      { value: 450 },
      { article: { ...article, fullContentHtml: undefined } }
    )
    await openMenu(w)
    expect(item('full-article')!.getAttribute('role')).toBe('menuitemcheckbox')
    expect(item('full-article')!.getAttribute('aria-checked')).toBe('false')
    expect(item('full-article')!.getAttribute('aria-busy')).toBe('false')
    item('full-article')!.click()
    await flushPromises()
    await openMenu(w)
    // The fetch never settles here, so the item reads busy while it is still off.
    expect(item('full-article')!.getAttribute('aria-busy')).toBe('true')
    expect(item('full-article')!.getAttribute('aria-checked')).toBe('false')
  })

  it('reads on when the article already has full text', async () => {
    const w = await mountFitted(
      { value: 450 },
      { article: { ...article, fullContentHtml: '<p>Saved</p>' } }
    )
    await openMenu(w)
    expect(item('full-article')!.getAttribute('aria-checked')).toBe('true')
  })

  it('has no Full article in the menu of a podcast or video', async () => {
    const w = await mountFitted({ value: 450 }, { article: mediaArticle })
    await openMenu(w)
    expect(item('open-original')).not.toBeNull()
    expect(item('full-article')).toBeNull()
  })

  it('returns to the full labels when the bar widens again', async () => {
    const room = { value: 450 }
    const w = await mountFitted(room)
    expect(w.find('[data-action="more-actions"]').exists()).toBe(true)
    room.value = 700
    observed?.()
    await flushPromises()
    expect(w.find('[data-action="more-actions"]').exists()).toBe(false)
    expect(labelled(w, 'open-original').text()).toBe('Open in browser')
  })

  it('re-fits when the language changes to longer labels', async () => {
    const room = { value: 650 }
    const w = await mountFitted(room, { article }, () =>
      document.documentElement.lang === 'de' ? 120 : 0
    )
    expect(labelled(w, 'open-original').text()).toBe('Open in browser')
    await setSessionLanguage('de')
    await flushPromises()
    expect(labelled(w, 'open-original').text()).toBe('')
    expect(labelled(w, 'open-original').attributes('aria-label')).toBe('Im Browser öffnen')
  })

  it('re-fits when the article changes', async () => {
    const room = { value: 550 }
    const w = await mountFitted(room)
    expect(labelled(w, 'open-original').text()).toBe('')
    room.value = 700
    await w.setProps({ article: mediaArticle })
    await flushPromises()
    expect(labelled(w, 'open-original').text()).toBe('Open in browser')
  })

  it('keeps the toolbar hooks', async () => {
    const w = await mountFitted({ value: 700 })
    expect(w.find('[role="toolbar"]').exists()).toBe(true)
    expect(labelled(w, 'full-article').attributes('aria-pressed')).toBe('false')
  })

  describe('Summarise', () => {
    let long: Article
    beforeEach(() => {
      long = {
        ...article,
        fullContentHtml: undefined,
        contentHtml: `<p>${'word '.repeat(400)}</p>`
      }
      const settings = useSettingsStore()
      settings.state.ai.enabled = true
      settings.state.ai.provider = 'anthropic'
      settings.state.ai.models.anthropic = 'demo-model'
      useAiStore().status = {
        enabled: true,
        provider: 'anthropic',
        model: 'demo-model',
        hasKey: {
          anthropic: true,
          gemini: false,
          openai: false,
          openrouter: false,
          ollama: false,
          'ollama-cloud': false
        },
        keychain: 'ok'
      }
    })

    it('shows its word while the labels fit', async () => {
      const w = await mountFitted({ value: 700 }, { article: long })
      expect(labelled(w, 'summarise').text()).toBe('Summarise')
    })

    it('drops its word in icon-only mode, keeping its name and a tooltip', async () => {
      const w = await mountFitted({ value: 550 }, { article: long })
      const b = labelled(w, 'summarise')
      expect(b.text()).toBe('')
      expect(b.classes()).toContain('size-8')
      expect(b.attributes('aria-label')).toBe('Summarise')
      expect(b.attributes('data-state')).toBe('closed')
    })

    it('moves into More actions as a checkbox item when icons are not enough', async () => {
      const w = await mountFitted({ value: 450 }, { article: long })
      expect(labelled(w, 'summarise').exists()).toBe(false)
      await openMenu(w)
      const el = item('summarise')!
      expect(el.getAttribute('role')).toBe('menuitemcheckbox')
      expect(el.textContent).toContain('Summarise')
      expect(el.getAttribute('aria-checked')).toBe('false')
      expect(el.getAttribute('aria-busy')).toBe('false')
      expect(el.previousElementSibling).toBe(item('full-article'))
    })

    it('presses from the menu and reads on once a summary is shown', async () => {
      const w = await mountFitted({ value: 450 }, { article: long })
      const press = vi.spyOn(useAiSummaryStore(), 'press').mockImplementation(() => {})
      await openMenu(w)
      item('summarise')!.click()
      await flushPromises()
      expect(press).toHaveBeenCalledWith(long)
      useAiSummaryStore().seedPreview(long.id, 'streaming')
      await flushPromises()
      await openMenu(w)
      expect(item('summarise')!.getAttribute('aria-busy')).toBe('true')
      expect(item('summarise')!.getAttribute('aria-checked')).toBe('true')
    })

    it('has no menu item when AI is not ready', async () => {
      useAiStore().status = null
      const w = await mountFitted({ value: 450 }, { article: long })
      await openMenu(w)
      expect(item('summarise')).toBeNull()
    })
  })
  describe('Listen', () => {
    let long: Article
    function aiWith(provider: 'gemini' | 'anthropic' | null): void {
      if (provider === null) return
      const settings = useSettingsStore()
      settings.state.ai.enabled = true
      settings.state.ai.provider = provider
      settings.state.ai.models[provider] = 'demo-model'
      useAiStore().status = {
        enabled: true,
        provider,
        model: 'demo-model',
        hasKey: {
          anthropic: true,
          gemini: true,
          openai: false,
          openrouter: false,
          ollama: false,
          'ollama-cloud': false
        },
        keychain: 'ok'
      }
    }
    beforeEach(() => {
      long = {
        ...article,
        fullContentHtml: undefined,
        contentHtml: `<p>${'word '.repeat(400)}</p>`
      }
    })

    it('shows its word while the labels fit', async () => {
      aiWith('gemini')
      const w = await mountFitted({ value: 700 }, { article: long })
      expect(labelled(w, 'listen').text()).toBe('Listen')
    })

    it('drops its word in icon-only mode, keeping its name and a tooltip', async () => {
      aiWith('gemini')
      const w = await mountFitted({ value: 550 }, { article: long })
      const b = labelled(w, 'listen')
      expect(b.text()).toBe('')
      expect(b.classes()).toContain('size-8')
      expect(b.attributes('aria-label')).toBe('Listen')
      expect(b.attributes('data-state')).toBe('closed')
    })

    it('moves into More actions as a checkbox item after Summarise', async () => {
      aiWith('gemini')
      const w = await mountFitted({ value: 450 }, { article: long })
      expect(labelled(w, 'listen').exists()).toBe(false)
      await openMenu(w)
      const el = item('listen')!
      expect(el.getAttribute('role')).toBe('menuitemcheckbox')
      expect(el.textContent).toContain('Listen')
      expect(el.getAttribute('aria-checked')).toBe('false')
      expect(el.getAttribute('aria-disabled')).toBeNull()
      expect(el.previousElementSibling).toBe(item('summarise'))
    })

    it('presses from the menu and reads on and busy while preparing', async () => {
      aiWith('gemini')
      const w = await mountFitted({ value: 450 }, { article: long })
      const press = vi.spyOn(useNarrationStore(), 'press').mockImplementation(() => {})
      await openMenu(w)
      item('listen')!.click()
      await flushPromises()
      expect(press).toHaveBeenCalledWith(long)
      const store = useNarrationStore()
      store.open = true
      store.articleId = long.id
      store.phase = 'preparing'
      await flushPromises()
      await openMenu(w)
      expect(item('listen')!.getAttribute('aria-checked')).toBe('true')
      expect(item('listen')!.getAttribute('aria-busy')).toBe('true')
    })

    it('is aria-disabled and inert in the menu when the provider cannot speak', async () => {
      aiWith('anthropic')
      const w = await mountFitted({ value: 450 }, { article: long })
      const press = vi.spyOn(useNarrationStore(), 'press')
      await openMenu(w)
      expect(item('listen')!.getAttribute('aria-disabled')).toBe('true')
      item('listen')!.click()
      await flushPromises()
      expect(press).not.toHaveBeenCalled()
    })

    it('has no menu item when it is not offered', async () => {
      const w = await mountFitted({ value: 450 }, { article: long })
      await openMenu(w)
      expect(item('listen')).toBeNull()
    })

    it('re-measures when it appears', async () => {
      // Listen adds 120 of width once it is on the bar.
      const room = { value: 650 }
      const w = await mountFitted(room, { article: long }, () =>
        mounted[mounted.length - 1]?.find('[data-action="listen"]').exists() ? 120 : 0
      )
      expect(labelled(w, 'open-original').text()).toBe('Open in browser')
      aiWith('gemini')
      await flushPromises()
      expect(labelled(w, 'listen').exists()).toBe(true)
      expect(labelled(w, 'open-original').text()).toBe('')
    })
  })
})
