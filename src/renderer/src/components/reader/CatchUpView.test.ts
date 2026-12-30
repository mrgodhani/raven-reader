import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import hostile from '@shared/ai/__fixtures__/digest/hostile.txt?raw'
import type { DigestRecord } from '@shared/ai/digest'
import { digestPlainText, parseDigest } from '@shared/ai/digestFormat'
import type { AiJobEvent } from '@shared/ai/types'
import type { CodedError } from '@shared/errors'
import type { ArticleSummary, RavenApi, SourceView } from '@shared/types'
import { resetI18nForTests, setSessionLanguage } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { setBridge } from '@/lib/bridge/port'
import { localDayRange } from '@/lib/time'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useAiStore } from '@/stores/ai'
import { useAiDigestStore } from '@/stores/aiDigest'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { inlineInset, WIN32_INLINE, WINDOW_CASES } from '@/test/windowInset'
import CatchUpView from './CatchUpView.vue'
import viewSource from './CatchUpView.vue?raw'
import chipSource from './CatchUpChip.vue?raw'

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))
vi.mock('vue-sonner', () => ({ toast }))

// The platform the window-controls tests run as; null leaves the real answer.
const fakePlatform = vi.hoisted(() => ({ value: null as RavenApi['platform'] | null }))
vi.mock('@/lib/backend', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/backend')>()
  return { ...real, platform: () => fakePlatform.value ?? real.platform() }
})

type Bridge = RavenApi['ai']
/** A job event as a test writes it: the job id is filled in. */
type EventBody<E = AiJobEvent> = E extends unknown ? Omit<E, 'jobId'> : never

enableAutoUnmount(afterEach)

const source: SourceView = { kind: 'all' }
let articles: ArticleSummary[]

async function setup(opts: { outputLanguage?: 'interface' | 'article' } = {}) {
  setActivePinia(createPinia())
  const settings = useSettingsStore()
  await settings.init(
    createMemoryBackend({
      settings: {
        ai: {
          enabled: true,
          provider: 'openai',
          models: { openai: 'gpt-test' },
          outputLanguage: opts.outputLanguage ?? 'interface'
        }
      }
    })
  )
  const library = useLibraryStore()
  await library.init(await sampleLibraryBackend())
  articles = (
    await library.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 12 })
  ).items
  library.noteFlags(articles.map((a) => ({ id: a.id, read: false, favourite: false })))

  let listener: (e: AiJobEvent) => void = () => undefined
  let next = 0
  const bridge = {
    status: vi.fn(async () => ({
      enabled: true,
      provider: 'openai' as const,
      model: 'gpt-test',
      hasKey: {
        anthropic: false,
        gemini: false,
        openai: true,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
      keychain: 'ok' as const
    })),
    setPrefs: vi.fn<Bridge['setPrefs']>(async () => undefined),
    saveKey: vi.fn<Bridge['saveKey']>(async () => ({ ok: true, models: [] })),
    removeKey: vi.fn<Bridge['removeKey']>(async () => undefined),
    listModels: vi.fn<Bridge['listModels']>(async () => ({ ok: true, models: [] })),
    test: vi.fn<Bridge['test']>(async () => ({ ok: true, ms: 1 })),
    start: vi.fn<Bridge['start']>(async () => ({ ok: true, jobId: `j${++next}` })),
    cancel: vi.fn<Bridge['cancel']>(async () => undefined),
    digestLatest: vi.fn<Bridge['digestLatest']>(async () => null),
    summaryFor: vi.fn<Bridge['summaryFor']>(async () => null),
    onJob: vi.fn((cb: (e: AiJobEvent) => void) => {
      listener = cb
      return () => undefined
    })
  } satisfies Bridge
  setBridge({ ai: bridge })
  await useAiStore().init()
  const ui = useUiStore()
  ui.openCatchUp(source, useAiDigestStore().keyFor(source))
  return {
    settings,
    library,
    ui,
    bridge,
    ai: useAiStore(),
    digest: useAiDigestStore(),
    emit: async (e: EventBody) => {
      listener({ jobId: `j${next}`, ...e } as AiJobEvent)
      await flushPromises()
    }
  }
}

type Ctx = Awaited<ReturnType<typeof setup>>

const table = (n: number) =>
  articles.slice(0, n).map((a, i) => ({
    n: i + 1,
    id: a.id,
    feedId: a.feedId,
    title: a.title,
    publishedAt: a.publishedAt
  }))

const meta = (n: number) => ({
  items: table(n),
  sent: n,
  total: n,
  language: 'en',
  provider: 'openai',
  model: 'gpt-test'
})

const CREATED = new Date(Date.now() - 3 * 3_600_000).toISOString()

const record = (text: string, n = 8, over: Partial<DigestRecord> = {}): DigestRecord => ({
  items: table(n).map((item) => ({ ...item, read: false, favourite: false, missing: false })),
  sent: n,
  total: n,
  language: 'en',
  provider: 'openai',
  model: 'gpt-test',
  text,
  newer: 0,
  truncated: false,
  createdAt: CREATED,
  ...over
})

const mountView = () =>
  mount(CatchUpView, {
    props: { source, briefingKey: useAiDigestStore().keyFor(source) },
    attachTo: document.body
  })

/** A saved briefing, opened with no request. */
async function saved(ctx: Ctx, rec: DigestRecord): Promise<VueWrapper> {
  ctx.bridge.digestLatest.mockResolvedValue(rec)
  await ctx.digest.open(source)
  const w = mountView()
  await flushPromises()
  return w
}

/** A new build, with the view on screen from the start. */
async function building(ctx: Ctx): Promise<VueWrapper> {
  await ctx.digest.open(source)
  const w = mountView()
  await flushPromises()
  return w
}

const action = (w: VueWrapper, name: string) => w.find(`[data-action="${name}"]`)
const actions = (w: VueWrapper) =>
  w.findAll('[role="toolbar"] [data-action]').map((b) => b.attributes('data-action'))
const briefing = (w: VueWrapper) => w.get('[data-briefing]')
const FORBIDDEN = 'script, img, a, iframe, style, svg image, object, embed, link, video, audio'

beforeEach(() => {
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
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
  toast.mockClear()
  toast.success.mockClear()
  toast.error.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the source files', () => {
  it('never use v-html', () => {
    expect(viewSource).not.toContain('v-html')
    expect(chipSource).not.toContain('v-html')
  })
})

describe('CatchUpView: the document', () => {
  it('is a labelled region with the source in the headline, in the reader’s column and size', async () => {
    const ctx = await setup()
    ctx.settings.state.reader.fontSize = 20
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    const region = w.get('section')
    expect(region.attributes('aria-label')).toBe('Catch-up')
    expect(region.attributes('style')).toContain('font-size: 20px')
    expect(region.attributes('style')).toContain('max-width: calc(68ch + 5rem)')
    expect(region.classes()).toEqual(expect.arrayContaining(['mx-auto', 'px-10', 'pt-9', 'pb-24']))
    expect(w.get('h1').text()).toBe('Catch-up: All articles')
  })

  it('leaves the column uncapped when the width is fluid', async () => {
    const ctx = await setup()
    ctx.settings.state.reader.width = 'fluid'
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    expect(w.get('section').attributes('style')).not.toContain('max-width')
  })

  it('names the source being caught up on', async () => {
    const ctx = await setup()
    const feed = ctx.library.feedsById.get(articles[0].feedId)!
    const feedSource: SourceView = { kind: 'feed', id: feed.id }
    const w = mount(CatchUpView, {
      props: { source: feedSource, briefingKey: ctx.digest.keyFor(feedSource) },
      attachTo: document.body
    })
    expect(w.get('h1').text()).toBe(`Catch-up: ${feed.title}`)
  })

  it('moves the meta line’s time on while the briefing stays open', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-12-04T12:00:00Z'))
    try {
      const ctx = await setup()
      const createdAt = new Date(Date.now() - 59 * 60_000).toISOString()
      const w = await saved(ctx, record('## Topic\n- Point [1]\n', 8, { createdAt }))
      const time = () => w.get('[data-meta] time').text()
      const before = time()
      vi.advanceTimersByTime(2 * 60_000)
      await flushPromises()
      expect(time()).not.toBe(before)
    } finally {
      vi.useRealTimers()
    }
  })

  it('has a meta line of the article count, the model and the time, joined by hidden dots', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    const line = w.get('[data-meta]')
    expect(line.classes()).toContain('tabular-nums')
    expect(line.classes()).toContain('text-[12px]')
    expect(line.text()).toContain('8 articles')
    const model = line.get('[data-model]')
    expect(model.text()).toBe('gpt-test')
    expect(model.attributes('dir')).toBe('ltr')
    const time = line.get('time')
    expect(time.attributes('datetime')).toBe(CREATED)
    expect(time.text()).toBe('3h ago')
    expect(time.attributes('title')).toBeTruthy()
    const dots = line.findAll('[aria-hidden="true"]')
    expect(dots).toHaveLength(2)
    for (const dot of dots) expect(dot.text()).toBe('·')
  })

  it('shows the model’s display name once the provider’s list is loaded', async () => {
    const ctx = await setup()
    ctx.ai.lists.openai = {
      phase: 'ready',
      models: [{ id: 'gpt-test', name: 'GPT Test' }],
      error: null
    }
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    expect(w.get('[data-model]').text()).toBe('GPT Test')
  })

  it('says when the input was capped and when newer unread articles have arrived', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1]\n', 8, { total: 40, newer: 3 }))
    expect(w.text()).toContain('Covers the newest 8 of 40 unread')
    expect(w.text()).toContain('3 newer unread aren’t in this catch-up')
  })

  it('leaves the capped and newer lines out when they don’t apply', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    expect(w.text()).not.toContain('Covers the newest')
    expect(w.text()).not.toContain('newer unread')
  })

  it('sets topics as body h2 and points as a list inside the article body styles', async () => {
    const ctx = await setup()
    const w = await saved(
      ctx,
      record('## Markets\n- Stocks **rose** sharply [1][2]\n- Bonds fell [3]\n\nA closing line.\n')
    )
    const body = briefing(w)
    expect(body.classes()).toContain('article-body')
    expect(body.get('h2').text()).toBe('Markets')
    const items = body.findAll('ul > li')
    expect(items).toHaveLength(2)
    expect(items[0].get('strong').text()).toBe('rose')
    expect(items[0].text()).toContain('Stocks rose sharply')
    expect(body.get('p').text()).toBe('A closing line.')
  })

  it('omits the heading of a topic with no title', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('- A point before any topic [1]\n'))
    expect(briefing(w).find('h2').exists()).toBe(false)
    expect(briefing(w).findAll('li')).toHaveLength(1)
  })
})

describe('CatchUpView: states', () => {
  it('loading, before the table arrives: a status line and Stop, nothing else', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    const status = w.get('[data-reading]')
    expect(status.attributes('role')).toBe('status')
    expect(status.classes()).toEqual(
      expect.arrayContaining(['text-[13px]', 'text-muted-foreground'])
    )
    expect(actions(w)).toEqual(['stop'])
    expect(w.find('[data-briefing]').exists()).toBe(false)
    expect(w.find('[data-caret]').exists()).toBe(false)
  })

  it('loading, once the table arrives: “Reading 8 articles…”, with no spinner', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'meta', meta: meta(8) })
    expect(w.get('[data-reading]').text()).toBe('Reading 8 articles…')
    expect(w.find('.animate-spin').exists()).toBe(false)
    expect(w.get('[data-meta]').text()).toContain('8 articles')
  })

  it('streaming: parsed topics and points, the unfinished line as plain text, and a caret', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'meta', meta: meta(8) })
    await ctx.emit({ type: 'delta', text: '## Markets\n- Stocks rose [1][2]\n- Bonds **fe' })
    expect(w.find('[data-reading]').exists()).toBe(false)
    const body = briefing(w)
    expect(body.attributes('aria-live')).toBe('off')
    expect(body.get('h2').text()).toBe('Markets')
    // The unfinished point is already the list's next item: no marker, still plain text, so
    // nothing jumps when its line ends.
    expect(body.findAll('li')).toHaveLength(2)
    const tail = body.get('[data-tail]')
    expect(tail.element.tagName).toBe('LI')
    expect(tail.element.parentElement).toBe(body.get('ul').element)
    expect(tail.text()).toBe('Bonds **fe')
    expect(tail.find('strong').exists()).toBe(false)
    const caret = w.get('[data-caret]')
    expect(caret.attributes('aria-hidden')).toBe('true')
    expect(caret.classes()).toContain('motion-reduce:hidden')
    expect(caret.classes()).toContain('w-0.5')
    expect(actions(w)).toEqual(['stop'])
    expect(w.find('[data-not-covered]').exists()).toBe(false)
    expect(w.find('[data-mark-read]').exists()).toBe(false)
  })

  it('streaming: an unfinished topic line is already a heading, and other text a paragraph', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'meta', meta: meta(8) })
    await ctx.emit({ type: 'delta', text: '## Markets\n- Stocks rose [1]\n## Bon' })
    let tail = briefing(w).get('[data-tail]')
    expect(tail.element.tagName).toBe('H2')
    expect(tail.text()).toBe('Bon')
    await ctx.emit({ type: 'delta', text: 'ds\nA closing li' })
    tail = briefing(w).get('[data-tail]')
    expect(tail.element.tagName).toBe('P')
    expect(tail.text()).toBe('A closing li')
  })

  it('Stop shows the filled stop glyph, not an outline square that reads as a checkbox', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    expect(action(w, 'stop').get('svg').classes()).toContain('fill-current')
  })

  it('stopped: Stop cancels, the partial text stays, “Stopped” joins the meta line', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'meta', meta: meta(8) })
    await ctx.emit({ type: 'delta', text: '## Markets\n- Stocks rose [1]\n' })
    await action(w, 'stop').trigger('click')
    await flushPromises()
    expect(ctx.bridge.cancel).toHaveBeenCalledWith('j1')
    expect(briefing(w).get('li').text()).toContain('Stocks rose')
    expect(w.get('[data-meta]').text()).toContain('Stopped')
    expect(w.find('[data-caret]').exists()).toBe(false)
    expect(actions(w)).toEqual(['copy', 'again'])
    expect(document.activeElement).toBe(action(w, 'again').element)
    // Unfinished: the model never got to the rest, so nothing claims it skipped them.
    expect(w.find('[data-not-covered]').exists()).toBe(false)
    expect(w.find('[data-mark-read]').exists()).toBe(false)
  })

  it('done: the caret goes and a polite status says the catch-up is ready', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    const live = w.get('[data-ready]')
    expect(live.attributes('aria-live')).toBe('polite')
    expect(live.classes()).toContain('sr-only')
    expect(live.text()).toBe('')
    await ctx.emit({ type: 'meta', meta: meta(8) })
    await ctx.emit({ type: 'delta', text: '## Markets\n- Stocks rose [1]\n' })
    ctx.bridge.digestLatest.mockResolvedValue(record('## Markets\n- Stocks rose [1]\n'))
    await ctx.emit({ type: 'done' })
    expect(w.get('[data-ready]').text()).toBe('Catch-up ready')
    expect(w.find('[data-caret]').exists()).toBe(false)
    expect(actions(w)).toEqual(['copy', 'again'])
    expect(w.get('[data-meta] time').attributes('datetime')).toBe(CREATED)
  })

  it('truncated: done, with the stopped-short line at the end', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Markets\n- Stocks rose [1]\n', 8, { truncated: true }))
    const line = w.get('[data-truncated]')
    expect(line.text()).toBe('This catch-up stopped short because the model ran out of room.')
    expect(line.classes()).toEqual(expect.arrayContaining(['text-[13px]', 'text-muted-foreground']))
  })

  it.each(['ai-no-key', 'ai-auth', 'ai-quota', 'ai-model-unavailable'] as const)(
    'error %s: the reason in the full-article voice, and Open AI settings',
    async (code) => {
      const ctx = await setup()
      const w = await building(ctx)
      await ctx.emit({ type: 'error', error: { code } })
      const box = w.get('[role="alert"]')
      const reasons: Record<string, string> = {
        'ai-no-key': 'No API key is saved for this provider.',
        'ai-auth': 'The provider didn’t accept your API key.',
        'ai-quota': 'Your account with the provider is out of credit or over its spending limit.',
        'ai-model-unavailable': 'This model isn’t available.'
      }
      expect(box.text()).toContain(`Couldn’t write the catch-up. ${reasons[code]}`)
      expect(box.classes()).toEqual(
        expect.arrayContaining(['rounded-lg', 'border', 'border-border'])
      )
      expect(box.find('.text-warning').exists()).toBe(true)
      const buttons = box.findAll('button')
      expect(buttons.map((b) => b.text())).toEqual(['Open AI settings'])
      await buttons[0].trigger('click')
      expect(ctx.ui.view).toBe('settings')
      expect(ctx.ui.settingsSection).toBe('ai')
    }
  )

  it.each([
    { code: 'ai-overloaded' },
    { code: 'ai-rate-limit' },
    { code: 'ai-too-long' },
    { code: 'network' },
    { code: 'http', status: 500 }
  ] as CodedError[])('error $code: Try again starts a new build', async (error) => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'error', error })
    const box = w.get('[role="alert"]')
    expect(box.text()).toContain('Couldn’t write the catch-up.')
    const buttons = box.findAll('button')
    expect(buttons.map((b) => b.text())).toEqual(['Try again'])
    await buttons[0].trigger('click')
    await flushPromises()
    expect(ctx.bridge.start).toHaveBeenCalledTimes(2)
    expect(w.find('[role="alert"]').exists()).toBe(false)
    expect(actions(w)).toEqual(['stop'])
    expect(document.activeElement).toBe(action(w, 'stop').element)
  })

  it('error ollama-unreachable: Try again first, then Open AI settings', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'error', error: { code: 'ollama-unreachable' } })
    const box = w.get('[role="alert"]')
    expect(box.text()).toContain('Raven can’t reach Ollama. Check that it’s running.')
    const buttons = box.findAll('button')
    expect(buttons.map((b) => b.text())).toEqual(['Try again', 'Open AI settings'])
    await buttons[1].trigger('click')
    expect(ctx.ui.settingsSection).toBe('ai')
  })

  it('error: partial text stays above the box', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'meta', meta: meta(8) })
    await ctx.emit({ type: 'delta', text: '## Markets\n- Stocks rose [1]\n' })
    await ctx.emit({ type: 'error', error: { code: 'ai-overloaded' } })
    const point = briefing(w).get('li').element
    const box = w.get('[role="alert"]').element
    expect(point.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(actions(w)).toEqual(['copy', 'again'])
    expect(w.find('[data-not-covered]').exists()).toBe(false)
    expect(w.find('[data-mark-read]').exists()).toBe(false)
  })

  it('error with no text yet: Catch up again, but nothing to copy', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'error', error: { code: 'ai-overloaded' } })
    expect(actions(w)).toEqual(['again'])
  })

  it('nothing unread: says so, with nothing to stop, copy or send again', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'meta', meta: meta(0) })
    await ctx.emit({ type: 'done' })
    expect(w.text()).toContain('Nothing unread here any more.')
    // The model was never called, so no meta line names it.
    expect(w.find('[data-meta]').exists()).toBe(false)
    expect(w.text()).not.toContain('gpt-test')
    expect(actions(w)).toEqual([])
    expect(w.find('[role="toolbar"]').exists()).toBe(false)
    expect(w.find('.app-drag.h-\\[52px\\]').exists()).toBe(true)
    expect(w.find('[data-reading]').exists()).toBe(false)
  })

  it('each point’s chips start their own row under its text', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- A short point [1][2]\n- A bare point\n'))
    const row = w.get('[data-chips]')
    expect(row.element.tagName).toBe('DIV')
    expect(row.classes()).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'gap-1', 'mt-1.5']))
    expect(row.classes()).not.toContain('inline-flex')
    // A point with chips keeps more room below than above them, so the row reads as its own.
    const [withChips, bare] = w.findAll('[data-briefing] li')
    expect(withChips.classes()).toContain('pb-1.5')
    expect(bare.classes()).not.toContain('pb-1.5')
  })

  it('no citations: a plain line, every item under Not covered, and no Mark covered as read', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- A point with no sources\n', 5))
    expect(w.get('[data-no-citations]').text()).toBe(
      'The model didn’t link any points to articles.'
    )
    expect(w.findAll('[data-not-covered] li')).toHaveLength(5)
    expect(w.find('[data-mark-read]').exists()).toBe(false)
  })

  it('says nothing about citations until the briefing is done: not while streaming, not once stopped', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'meta', meta: meta(5) })
    // A first point often arrives before its citation does.
    await ctx.emit({ type: 'delta', text: '## Topic\n- A point with no sources yet\n' })
    expect(w.find('[data-no-citations]').exists()).toBe(false)
    await action(w, 'stop').trigger('click')
    await flushPromises()
    expect(w.find('[data-no-citations]').exists()).toBe(false)
  })
})

describe('CatchUpView: the toolbar', () => {
  it('Catch up again past midnight rebuilds the Today briefing on screen, for its own day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T23:50:00'))
    try {
      const ctx = await setup()
      const today: SourceView = { kind: 'today' }
      ctx.bridge.digestLatest.mockResolvedValue(record('## Topic\n- Point [1]\n'))
      const key = await ctx.digest.show(today)
      const day = localDayRange(new Date())
      const w = mount(CatchUpView, {
        props: { source: today, briefingKey: key },
        attachTo: document.body
      })
      await flushPromises()
      vi.setSystemTime(new Date('2026-12-05T00:05:00'))
      await action(w, 'again').trigger('click')
      await flushPromises()
      expect(ctx.bridge.start).toHaveBeenLastCalledWith({
        kind: 'digest',
        args: expect.objectContaining({ source: today, today: day })
      })
      expect(action(w, 'stop').exists()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('is the 52px drag bar with a hairline, its buttons out of the drag region', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    const bar = w.get('[role="toolbar"]')
    expect(bar.classes()).toEqual(
      expect.arrayContaining(['app-drag', 'h-[52px]', 'border-b', 'border-border'])
    )
    expect(bar.attributes('aria-label')).toBe('Catch-up')
    const again = action(w, 'again')
    expect(again.element.closest('.app-no-drag')).not.toBeNull()
    expect(again.text()).toBe('Catch up again')
    expect(action(w, 'copy').text()).toBe('Copy')
  })

  it('Catch up again builds a new briefing and moves focus to Stop', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    await action(w, 'again').trigger('click')
    await flushPromises()
    expect(ctx.bridge.start).toHaveBeenCalledTimes(1)
    expect(actions(w)).toEqual(['stop'])
    expect(document.activeElement).toBe(action(w, 'stop').element)
  })

  it('drops the words when the pane is too narrow, keeping names and tooltips', async () => {
    let observed: (() => void) | undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observed = callback
        }
        observe = vi.fn()
        unobserve = vi.fn()
        disconnect = vi.fn()
      }
    )
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    const bar = w.get('[role="toolbar"]').element as HTMLElement
    Object.defineProperty(bar, 'clientWidth', { configurable: true, get: () => 200 })
    Object.defineProperty(bar, 'scrollWidth', {
      configurable: true,
      get: () => (bar.querySelector('[data-action="again"]')?.textContent?.trim() ? 400 : 200)
    })
    observed?.()
    await flushPromises()
    for (const [name, label] of [
      ['copy', 'Copy'],
      ['again', 'Catch up again']
    ]) {
      const b = action(w, name)
      expect(b.text()).toBe('')
      expect(b.attributes('aria-label')).toBe(label)
      expect(b.classes()).toContain('size-8')
    }
    await action(w, 'again').trigger('focus')
    await flushPromises()
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('Catch up again')
  })

  it('keeps the words, with no tooltip, while they fit', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    await action(w, 'again').trigger('focus')
    await flushPromises()
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
  })
})

describe('CatchUpView: chips', () => {
  it('follow each point in citation order, de-duplicated, and skip numbers outside the table', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [3][1][3][99]\n'))
    const chips = briefing(w).findAll('li [data-chip-title]')
    expect(chips.map((c) => c.text())).toEqual([articles[2].title, articles[0].title])
  })

  it('open the article from the briefing, keeping the way back', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [2]\n'))
    await briefing(w).get('li button').trigger('click')
    expect(ctx.ui.selectedId).toBe(articles[1].id)
    expect(ctx.ui.returnToCatchUp).toBe(true)
    expect(ctx.ui.catchUp).toEqual(source)
    expect(ctx.library.stateFor(articles[1].id).read).toBe(true)
  })

  it('follow read state', async () => {
    const ctx = await setup()
    const rec = record('## Topic\n- Point [1][2]\n')
    rec.items[0].read = true
    const w = await saved(ctx, rec)
    const [first, second] = briefing(w).findAll('li [data-chip-title]')
    expect(first.classes()).toContain('font-normal')
    expect(second.classes()).toContain('font-medium')
  })

  it('are disabled for an article that has left the library', async () => {
    const ctx = await setup()
    const rec = record('## Topic\n- Point [2]\n')
    rec.items[1].missing = true
    const w = await saved(ctx, rec)
    const chip = briefing(w).get('li button')
    expect(chip.attributes('aria-disabled')).toBe('true')
    await chip.trigger('click')
    expect(ctx.ui.selectedId).toBeNull()
  })

  it('show six, then a “+n” chip that reveals the rest in place', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1][2][3][4][5][6][7][8][9]\n', 10))
    const point = briefing(w).get('li')
    expect(point.findAll('[data-chip-title]')).toHaveLength(6)
    const more = point.get('[data-more]')
    expect(more.text()).toBe('+3')
    expect(more.attributes('aria-label')).toBe('Show 3 more articles')
    await more.trigger('click')
    await flushPromises()
    const chips = briefing(w).get('li').findAll('[data-chip-title]')
    expect(chips.map((c) => c.text())).toEqual(articles.slice(0, 9).map((a) => a.title))
    expect(briefing(w).find('[data-more]').exists()).toBe(false)
    expect(document.activeElement?.querySelector('[data-chip-title]')?.textContent).toBe(
      articles[6].title
    )
  })

  it('sit after the point’s text, wrapping in a group with 4px gaps', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point text [1][2]\n'))
    const point = briefing(w).get('li')
    expect(point.text().startsWith('Point text')).toBe(true)
    const group = point.get('[data-chips]')
    expect(group.classes()).toEqual(expect.arrayContaining(['flex-wrap', 'gap-1']))
  })
})

describe('CatchUpView: Not covered', () => {
  it('lists exactly the items no point cites, with a tabular count', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1][2]\n- Another [3]\n'))
    const group = w.get('[data-not-covered]')
    expect(group.get('h2').text()).toContain('Not covered')
    const count = group.get('[data-count]')
    expect(count.text()).toBe('5')
    expect(count.classes()).toContain('tabular-nums')
    const rows = group.findAll('li button')
    expect(rows.map((r) => r.get('[data-row-title]').text())).toEqual(
      articles.slice(3, 8).map((a) => a.title)
    )
    for (const row of rows) {
      expect(row.get('[data-row-title]').attributes('dir')).toBe('auto')
      expect(row.get('time').classes()).toContain('tabular-nums')
    }
  })

  it('opens a row’s article from the briefing', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    await w.get('[data-not-covered] li button').trigger('click')
    expect(ctx.ui.selectedId).toBe(articles[1].id)
    expect(ctx.ui.returnToCatchUp).toBe(true)
  })

  it('weights rows by read state', async () => {
    const ctx = await setup()
    const rec = record('## Topic\n- Point [1]\n', 3)
    rec.items[1].read = true
    const w = await saved(ctx, rec)
    const [read, unread] = w.findAll('[data-not-covered] [data-row-title]')
    expect(read.classes()).toEqual(expect.arrayContaining(['font-normal', 'text-muted-foreground']))
    expect(unread.classes()).toEqual(expect.arrayContaining(['font-semibold', 'text-foreground']))
  })

  it('is absent when every item is cited', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Topic\n- Point [1][2][3]\n', 3))
    expect(w.find('[data-not-covered]').exists()).toBe(false)
  })
})

describe('CatchUpView: Mark covered as read', () => {
  it('marks exactly the covered, still-unread articles, with the toast and Undo', async () => {
    const ctx = await setup()
    const rec = record('## Topic\n- Point [1][2]\n- Another [3]\n')
    rec.items[1].read = true
    const w = await saved(ctx, rec)
    const button = w.get('[data-mark-read]')
    expect(button.text()).toBe('Mark 2 covered as read')
    await button.trigger('click')
    await flushPromises()
    const read = (i: number) => ctx.library.stateFor(articles[i].id).read
    expect([0, 1, 2].map(read)).toEqual([true, true, true])
    expect([3, 4, 5, 6, 7].map(read)).toEqual([false, false, false, false, false])
    expect(toast).toHaveBeenCalledWith(
      'Marked 2 articles as read',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) })
    )
    expect(ctx.ui.catchUp).toEqual(source)
    expect(ctx.ui.selectedId).toBeNull()
    expect(w.find('[data-mark-read]').exists()).toBe(false)

    const { action: undo } = toast.mock.calls[0][1] as { action: { onClick: () => void } }
    undo.onClick()
    await flushPromises()
    expect([0, 1, 2].map(read)).toEqual([false, true, false])
  })

  it('is absent when every covered article is already read', async () => {
    const ctx = await setup()
    const rec = record('## Topic\n- Point [1]\n')
    rec.items[0].read = true
    const w = await saved(ctx, rec)
    expect(w.find('[data-mark-read]').exists()).toBe(false)
  })
})

describe('CatchUpView: Copy', () => {
  it('puts the briefing on the clipboard as plain text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const ctx = await setup()
    const text = '## Markets\n- Stocks **rose** [1][2]\n'
    const w = await saved(ctx, record(text))
    await action(w, 'copy').trigger('click')
    await flushPromises()
    const expected = digestPlainText(parseDigest(text, 8, { complete: true }), table(8))
    expect(expected).toBe(`Markets\n- Stocks rose (${articles[0].title}; ${articles[1].title})`)
    expect(writeText).toHaveBeenCalledWith(expected)
    expect(toast.success).toHaveBeenCalledWith('Catch-up copied')
  })

  it('says so when the clipboard refuses', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const ctx = await setup()
    const w = await saved(ctx, record('## Markets\n- Stocks rose [1]\n'))
    await action(w, 'copy').trigger('click')
    await flushPromises()
    expect(toast.error).toHaveBeenCalledWith('Clipboard access was refused.')
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('CatchUpView: direction and language', () => {
  it('marks the briefing text dir="auto" with the language it was written in', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record('## Markets\n- Stocks rose [1]\n\nA line.\n'))
    const body = briefing(w)
    expect(body.attributes('dir')).toBe('auto')
    expect(body.attributes('lang')).toBe('en')
    expect(body.get('h2').attributes('dir')).toBe('auto')
    expect(body.get('li').attributes('dir')).toBe('auto')
    expect(body.get('p').attributes('dir')).toBe('auto')
    expect(body.get('[data-chip-title]').attributes('dir')).toBe('auto')
  })

  it('gives no lang when each topic is written in its articles’ own language', async () => {
    const ctx = await setup({ outputLanguage: 'article' })
    const w = await saved(
      ctx,
      record('## Markets\n- Stocks rose [1]\n', 8, { language: 'article' })
    )
    expect(briefing(w).attributes('lang')).toBeUndefined()
    expect(briefing(w).attributes('dir')).toBe('auto')
  })

  it('takes lang from the language the briefing was written in, not today’s setting', async () => {
    const ctx = await setup({ outputLanguage: 'interface' })
    const w = await saved(ctx, record('## Märkte\n- Aktien stiegen [1]\n', 8, { language: 'de' }))
    expect(briefing(w).attributes('lang')).toBe('de')
    w.unmount()
    const ctx2 = await setup({ outputLanguage: 'interface' })
    const w2 = await saved(
      ctx2,
      record('## Markets\n- Stocks rose [1]\n', 8, { language: 'article' })
    )
    expect(briefing(w2).attributes('lang')).toBeUndefined()
  })
})

describe('CatchUpView: hostile output', () => {
  it('renders every tag, link and image the model writes as inert text', async () => {
    const ctx = await setup()
    const w = await saved(ctx, record(hostile, 4))
    expect(w.element.querySelectorAll(FORBIDDEN)).toHaveLength(0)
    expect(document.body.querySelectorAll(FORBIDDEN)).toHaveLength(0)
    expect(w.text()).toContain("<script>alert('x')</script>")
    expect(w.text()).toContain('<img src=x onerror=alert(1)> Breaking news')
    // The only buttons are Raven's own: toolbar actions, chips, rows, Mark covered as read.
    for (const button of briefing(w).findAll('button'))
      expect(button.find('[data-chip-title]').exists()).toBe(true)
  })

  it('stays inert at every step while it streams', async () => {
    const ctx = await setup()
    const w = await building(ctx)
    await ctx.emit({ type: 'meta', meta: meta(4) })
    for (let i = 0; i < hostile.length; i += 23) {
      await ctx.emit({ type: 'delta', text: hostile.slice(i, i + 23) })
      expect(w.element.querySelectorAll(FORBIDDEN)).toHaveLength(0)
    }
  })
})

describe('CatchUpView: window-controls inset', () => {
  afterEach(() => {
    fakePlatform.value = null
    resetI18nForTests()
  })

  // The bar's end is at the window's buttons in right to left on a Mac (the traffic lights,
  // top-left) and in left to right on Windows (the caption buttons, top-right).
  // Focus needs an open article, so it never shows with Catch up; the bar ignores the flag.
  const expected = (c: (typeof WINDOW_CASES)[number]) => {
    if (c.platform === 'darwin' && c.dir === 'rtl') return { start: null, end: '96px' }
    if (c.platform === 'win32' && c.dir === 'ltr') return { start: null, end: WIN32_INLINE }
    return { start: null, end: null }
  }

  it.each(WINDOW_CASES)('$platform $dir, Focus $focus', async (c) => {
    const ctx = await setup()
    fakePlatform.value = c.platform
    if (c.dir === 'rtl') await setSessionLanguage('ar')
    ctx.ui.focus = c.focus
    const w = await saved(ctx, record('## Topic\n- Point [1]\n'))
    const bar = (w.element as Element).firstElementChild!
    expect(bar.classList.contains('app-drag')).toBe(true)
    expect(inlineInset(bar, c.dir)).toEqual(expected(c))
  })
})
