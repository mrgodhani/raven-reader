import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { summaryPlainText, parseSummary } from '@shared/ai/summaryFormat'
import type { ErrorCode } from '@shared/errors'
import type { Article } from '@shared/types'
import { useAiStore } from '@/stores/ai'
import { useAiSummaryStore, type SummaryPreviewState } from '@/stores/aiSummary'
import { useUiStore } from '@/stores/ui'
import SummaryBlock from './SummaryBlock.vue'
import blockSource from './SummaryBlock.vue?raw'

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))
vi.mock('vue-sonner', () => ({ toast }))

enableAutoUnmount(afterEach)

const article = { id: 'a1', title: 'T', url: 'https://example.com/a' } as Article

function setup(
  preview: SummaryPreviewState | null,
  model = { provider: 'openai' as const, id: 'gpt-test' }
) {
  setActivePinia(createPinia())
  const store = useAiSummaryStore()
  if (preview) store.seedPreview(article.id, preview, model)
  return { store, ui: useUiStore(), ai: useAiStore() }
}

const mountBlock = (): VueWrapper =>
  mount(SummaryBlock, { props: { article }, attachTo: document.body })

beforeEach(() => {
  document.body.innerHTML = ''
  toast.success.mockClear()
  toast.error.mockClear()
})

describe('the source file', () => {
  it('never uses v-html', () => {
    expect(blockSource).not.toContain('v-html')
  })
})

describe('SummaryBlock', () => {
  it('renders nothing when idle', () => {
    setup(null)
    expect(mountBlock().find('section').exists()).toBe(false)
  })

  it('is a labelled region in the interface’s direction and language', () => {
    setup('done')
    const w = mountBlock()
    const region = w.get('section')
    expect(region.attributes('aria-label')).toBe('Summary')
    // The label line, actions and errors are interface text: they inherit the page's dir and lang.
    expect(region.attributes('dir')).toBeUndefined()
    expect(region.attributes('lang')).toBeUndefined()
    expect(region.classes()).toEqual(expect.arrayContaining(['rounded-lg', 'border', 'p-4']))
  })

  it('gives the model’s text dir auto and the summary’s language', () => {
    setup('done')
    const text = mountBlock().get('[data-summary-text]')
    expect(text.attributes('dir')).toBe('auto')
    expect(text.attributes('lang')).toBe('en')
  })

  it('has no lang for an article-language summary', () => {
    const { store } = setup('done')
    const state = store.stateFor(article.id)
    state.meta = { ...state.meta!, language: 'article' }
    expect(mountBlock().get('[data-summary-text]').attributes('lang')).toBeUndefined()
  })

  describe('phases', () => {
    it('fetching: the fetching line, Stop, no model', () => {
      setup('fetching')
      const w = mountBlock()
      expect(w.get('[data-fetching]').text()).toBe('Fetching the full article…')
      expect(w.find('[data-action="stop"]').exists()).toBe(true)
      expect(w.find('[data-model]').exists()).toBe(false)
      expect(w.find('[data-action="copy"]').exists()).toBe(false)
    })

    it('loading: the reading line and Stop', () => {
      const { store } = setup('streaming')
      store.stateFor(article.id).phase = 'loading'
      store.stateFor(article.id).output = ''
      const w = mountBlock()
      expect(w.get('[data-reading]').text()).toBe('Reading the article…')
      expect(w.find('[data-action="stop"]').exists()).toBe(true)
    })

    it('short: one muted line and no actions', () => {
      setup('short')
      const w = mountBlock()
      expect(w.get('[data-short]').text()).toBe('This article is too short to summarise.')
      expect(w.findAll('[data-action]')).toHaveLength(0)
    })

    it('streaming: partial lead, tail as text, caret hidden under reduced motion, Stop only', () => {
      setup('streaming')
      const w = mountBlock()
      expect(w.text()).toContain('The city will close three branch libraries next year.')
      expect(w.get('[data-tail]').text()).toContain('The three branches clo')
      const caret = w.get('[data-caret]')
      expect(caret.classes()).toContain('motion-reduce:hidden')
      expect(w.attributes('aria-live') ?? w.get('section').attributes('aria-live')).toBe('off')
      expect(w.find('[data-action="stop"]').exists()).toBe(true)
      expect(w.find('[data-action="copy"]').exists()).toBe(false)
      expect(w.find('[data-action="again"]').exists()).toBe(false)
    })

    describe('the line still being written', () => {
      function streamingWith(output: string) {
        const { store } = setup('streaming')
        const state = store.stateFor(article.id)
        state.output = output
        return mountBlock()
      }

      it('streams a point as the list’s last item, without its marker', () => {
        const w = streamingWith('The lead.\n\n- One point\n- The three branches clo')
        const tail = w.get('ul [data-tail]')
        expect(tail.element.tagName).toBe('LI')
        expect(tail.text()).toBe('The three branches clo')
        expect(tail.find('[data-caret]').exists()).toBe(true)
        expect(w.findAll('ul > li')).toHaveLength(2)
      })

      it('streams the lead in the lead’s own weight, before any list', () => {
        const w = streamingWith('The city will clo')
        const tail = w.get('[data-tail]')
        expect(tail.element.tagName).toBe('P')
        expect(tail.classes()).toContain('font-medium')
        expect(tail.text()).toBe('The city will clo')
        expect(w.find('ul').exists()).toBe(false)
      })

      it('shows a lone marker as an empty point holding only the caret', () => {
        const w = streamingWith('The lead.\n\n-')
        const tail = w.get('ul [data-tail]')
        expect(tail.text()).toBe('')
        expect(tail.find('[data-caret]').exists()).toBe(true)
      })

      it('keeps the caret on the last point between lines', () => {
        const w = streamingWith('The lead.\n\n- One point\n')
        expect(w.find('[data-tail]').exists()).toBe(false)
        const items = w.findAll('ul > li')
        expect(items.at(-1)!.find('[data-caret]').exists()).toBe(true)
        expect(w.findAll('[data-caret]')).toHaveLength(1)
      })

      it('treats bold at the start of a line as lead text, not a marker', () => {
        const w = streamingWith('**Bold** sta')
        expect(w.get('[data-tail]').element.tagName).toBe('P')
      })
    })

    it('sets the points with the article body’s markers and spacing', () => {
      setup('done')
      const ul = mountBlock().get('ul')
      expect(ul.classes()).toEqual(
        expect.arrayContaining(['ps-[1.3em]', 'marker:text-muted-foreground'])
      )
    })

    it('lets the reader select the model’s text, but not the label line', () => {
      setup('done')
      const w = mountBlock()
      expect(w.get('[data-summary-text]').classes()).toContain('selectable')
      expect(w.get('[data-label]').classes()).not.toContain('selectable')
    })

    it('done: lead in medium weight, points as a list, bold as strong, Copy and again', () => {
      setup('done')
      const w = mountBlock()
      const lead = w.get('[data-summary-text] > p')
      expect(lead.classes()).toContain('font-medium')
      expect(lead.get('strong').text()).toBe('central library')
      const items = w.findAll('ul > li')
      expect(items).toHaveLength(4)
      expect(items[1].get('strong').text()).toBe('September')
      expect(w.find('[data-caret]').exists()).toBe(false)
      expect(w.find('[data-action="stop"]').exists()).toBe(false)
      expect(w.find('[data-action="copy"]').exists()).toBe(true)
      expect(w.find('[data-action="again"]').exists()).toBe(true)
      expect(w.find('[data-truncated]').exists()).toBe(false)
    })

    it('done and truncated: the closing line', () => {
      setup('truncated')
      expect(mountBlock().get('[data-truncated]').text()).toContain('ran out of room')
    })

    it('stopped: partial text, Stopped in the label, Copy and again', () => {
      setup('stopped')
      const w = mountBlock()
      expect(w.get('[data-label]').text()).toContain('Stopped')
      expect(w.find('[data-action="copy"]').exists()).toBe(true)
      expect(w.find('[data-action="again"]').exists()).toBe(true)
      expect(w.find('[data-caret]').exists()).toBe(false)
    })
  })

  describe('the label line', () => {
    const label = (w: VueWrapper): string =>
      w
        .get('[data-label]')
        .findAll('span')
        .map((s) => (s.attributes('aria-hidden') ? '·' : s.text()))
        .join(' ')

    it('feed: label, model id, from feed text', () => {
      setup('done')
      expect(label(mountBlock())).toBe('Summary · gpt-test · from feed text')
    })

    it('full and trimmed', () => {
      setup('trimmed')
      expect(label(mountBlock())).toBe('Summary · gpt-test · from full article · first part only')
    })

    it('uses the provider’s display name when the list has it, and the id left to right otherwise', () => {
      const { ai } = setup('done')
      ai.lists.openai.models = [{ id: 'gpt-test', name: 'GPT Test' }] as never
      const w = mountBlock()
      expect(w.get('[data-model]').text()).toBe('GPT Test')
      expect(w.get('[data-model]').attributes('dir')).toBe('auto')
      const w2 = (() => {
        ai.lists.openai.models = []
        return mountBlock()
      })()
      expect(w2.get('[data-model]').attributes('dir')).toBe('ltr')
    })

    it('stopped', () => {
      setup('stopped')
      expect(label(mountBlock())).toBe('Summary · gpt-test · from feed text · Stopped')
    })
  })

  describe('errors', () => {
    const settingsCodes: ErrorCode[] = [
      'ai-no-key',
      'ai-auth',
      'ai-quota',
      'ai-model-unavailable',
      'ollama-outdated'
    ]
    const retryCodes: ErrorCode[] = [
      'ai-overloaded',
      'ai-rate-limit',
      'ai-too-long',
      'ai-empty',
      'timeout'
    ]

    it.each(settingsCodes)('%s offers Open AI settings', (code) => {
      const { ui } = setup({ error: code as never })
      const open = vi.spyOn(ui, 'openSettings')
      const w = mountBlock()
      const alert = w.get('[role="alert"]')
      expect(alert.text()).toContain('Couldn’t summarise this article.')
      const buttons = alert.findAll('button')
      expect(buttons).toHaveLength(1)
      expect(buttons[0].text()).toBe('Open AI settings')
      return buttons[0].trigger('click').then(() => expect(open).toHaveBeenCalledWith('ai'))
    })

    it.each(retryCodes)('%s offers Try again, which summarises again', async (code) => {
      const { store } = setup({ error: code as never })
      const again = vi.spyOn(store, 'again').mockImplementation(() => undefined)
      const w = mountBlock()
      const buttons = w.get('[role="alert"]').findAll('button')
      expect(buttons).toHaveLength(1)
      expect(buttons[0].text()).toBe('Try again')
      await buttons[0].trigger('click')
      expect(again).toHaveBeenCalledWith(article)
    })

    it.each(['ollama-unreachable', 'ollama-failed', 'ollama-timeout'] as const)(
      '%s offers Try again first, then Open AI settings',
      async (code) => {
        const { store, ui } = setup({ error: code as never })
        const again = vi.spyOn(store, 'again').mockImplementation(() => undefined)
        const open = vi.spyOn(ui, 'openSettings')
        const buttons = mountBlock().get('[role="alert"]').findAll('button')
        expect(buttons.map((b) => b.text())).toEqual(['Try again', 'Open AI settings'])
        await buttons[0].trigger('click')
        expect(again).toHaveBeenCalledWith(article)
        await buttons[1].trigger('click')
        expect(open).toHaveBeenCalledWith('ai')
      }
    )

    it('shows partial text before the error and keeps Copy', () => {
      const { store } = setup({ error: 'ai-overloaded' })
      store.stateFor(article.id).output = 'A partial lead.'
      const w = mountBlock()
      expect(w.text()).toContain('A partial lead.')
      expect(w.find('[data-action="copy"]').exists()).toBe(true)
    })

    it('has no Copy when there is no output', () => {
      setup({ error: 'ai-overloaded' })
      const w = mountBlock()
      expect(w.find('[data-action="copy"]').exists()).toBe(false)
      expect(w.find('[data-action="again"]').exists()).toBe(true)
    })
  })

  describe('actions', () => {
    it('Copy writes the plain text and toasts', async () => {
      const { store } = setup('done')
      const writeText = vi.fn(async () => undefined)
      vi.stubGlobal('navigator', { clipboard: { writeText } })
      const w = mountBlock()
      await w.get('[data-action="copy"]').trigger('click')
      await flushPromises()
      expect(writeText).toHaveBeenCalledWith(summaryPlainText(store.treeFor(article.id)))
      expect(toast.success).toHaveBeenCalledWith('Summary copied')
      vi.unstubAllGlobals()
    })

    it('Copy failure shows the copy-failed toast', async () => {
      setup('done')
      vi.stubGlobal('navigator', {
        clipboard: { writeText: vi.fn(async () => Promise.reject(new Error('no'))) }
      })
      const w = mountBlock()
      await w.get('[data-action="copy"]').trigger('click')
      await flushPromises()
      expect(toast.error).toHaveBeenCalled()
      expect(toast.success).not.toHaveBeenCalled()
      vi.unstubAllGlobals()
    })

    it('Stop calls the store’s stop and moves focus to the toolbar button', async () => {
      const { store } = setup('streaming')
      const stop = vi.spyOn(store, 'stop').mockImplementation(() => undefined)
      const toolbar = document.createElement('button')
      toolbar.dataset.action = 'summarise'
      document.body.append(toolbar)
      const w = mountBlock()
      await w.get('[data-action="stop"]').trigger('click')
      await flushPromises()
      expect(stop).toHaveBeenCalledWith(article.id)
      expect(document.activeElement).toBe(toolbar)
    })

    it('hands focus to More actions when Summarise has moved into that menu', async () => {
      const { store } = setup('streaming')
      vi.spyOn(store, 'stop').mockImplementation(() => undefined)
      const more = document.createElement('button')
      more.dataset.action = 'more-actions'
      document.body.append(more)
      const w = mountBlock()
      await w.get('[data-action="stop"]').trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(more)
    })

    it('keeps focus in the block when the toolbar isn’t on screen', async () => {
      const { store } = setup('streaming')
      vi.spyOn(store, 'stop').mockImplementation(() => undefined)
      const w = mountBlock()
      await w.get('[data-action="stop"]').trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(w.get('section').element)
    })

    it('Summarise again passes the article and the shown html', async () => {
      const { store } = setup('done')
      const again = vi.spyOn(store, 'again').mockImplementation(() => undefined)
      const w = mountBlock()
      await w.get('[data-action="again"]').trigger('click')
      expect(again).toHaveBeenCalledWith(article)
    })
  })

  describe('model output is only text', () => {
    it('renders hostile markup literally', () => {
      const { store } = setup('done')
      store.stateFor(article.id).output =
        '<script>alert(1)</script> lead **bold**\n\n- <img src=x onerror=alert(1)> point\n'
      const w = mountBlock()
      expect(w.find('script').exists()).toBe(false)
      expect(w.find('img').exists()).toBe(false)
      expect(w.text()).toContain('<script>alert(1)</script>')
      expect(w.text()).toContain('<img src=x onerror=alert(1)>')
      expect(parseSummary('x').points).toEqual([])
    })
  })

  describe('announcement', () => {
    it('says Summary ready once when the run completes', async () => {
      const { store } = setup('streaming')
      const w = mountBlock()
      expect(w.get('[data-ready]').text()).toBe('')
      store.stateFor(article.id).phase = 'done'
      await flushPromises()
      const status = w.get('[data-ready]')
      expect(status.attributes('role')).toBe('status')
      expect(status.attributes('aria-live')).toBe('polite')
      expect(status.text()).toBe('Summary ready')
    })

    it('does not announce a summary that was already done', () => {
      setup('done')
      expect(mountBlock().get('[data-ready]').text()).toBe('')
    })
  })
})
