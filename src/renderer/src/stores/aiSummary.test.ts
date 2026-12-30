import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { SummaryRecord } from '@shared/ai/summary'
import type { AiJobEvent } from '@shared/ai/types'
import type { Article, RavenApi } from '@shared/types'
import type { FullArticleResult } from '@/lib/fullArticle'
import { createMemoryBackend } from '@/lib/persist'
import { setBridge } from '@/lib/bridge/port'
import { initI18n, resetI18nForTests } from '@/composables/useI18n'
import { useAiStore } from './ai'
import { useAiSummaryStore } from './aiSummary'
import { useFullArticleStore } from './fullArticle'
import { useSettingsStore } from './settings'

type Bridge = RavenApi['ai']

vi.mock('./saveNotice', () => ({
  reportSaveError: vi.fn(),
  reportLoadError: vi.fn(),
  reportLibraryProblem: vi.fn(),
  announceLibraryProblem: vi.fn()
}))

// Each full-article fetch waits until the test settles it.
type Pending = { url: string; resolve: (result: FullArticleResult) => void }
const pending: Pending[] = []
const fetchFullArticle = vi.fn(
  (article: Pick<Article, 'url'>) =>
    new Promise<FullArticleResult>((resolve) => pending.push({ url: article.url, resolve }))
)
vi.mock('@/lib/fullArticle', () => ({
  fetchFullArticle: (article: Pick<Article, 'url'>) => fetchFullArticle(article)
}))

function answer(url: string, result: FullArticleResult): void {
  const i = pending.findIndex((p) => p.url === url)
  if (i < 0) throw new Error(`no pending fetch for ${url}`)
  pending.splice(i, 1)[0].resolve(result)
}

const longHtml = (label = 'Long'): string => `<p>${label} ${'enough words here '.repeat(80)}</p>`
const shortHtml = '<p>Only a short excerpt.</p>'

function article(id: string, over: Partial<Article> = {}): Article {
  return reactive({
    id,
    feedId: 'f1',
    title: `Title ${id}`,
    url: `https://example.com/${id}`,
    publishedAt: '2026-12-01T10:00:00Z',
    summary: '',
    contentHtml: longHtml(id),
    ...over
  }) as Article
}

const meta = {
  text: 'feed',
  trimmed: false,
  provider: 'anthropic',
  model: 'claude-test',
  language: 'en'
} as const

const record = (over: Partial<SummaryRecord> = {}): SummaryRecord => ({
  articleId: 'a1',
  output: 'Saved lead.\n\n- One\n- Two\n- Three\n',
  truncated: false,
  createdAt: '2026-12-02T08:00:00Z',
  ...meta,
  ...over
})

async function setup(opts: { ready?: boolean; outputLanguage?: 'interface' | 'article' } = {}) {
  setActivePinia(createPinia())
  resetI18nForTests()
  pending.length = 0
  fetchFullArticle.mockClear()
  const ready = opts.ready ?? true
  const settings = useSettingsStore()
  await settings.init(
    createMemoryBackend({
      settings: {
        ai: {
          enabled: ready,
          provider: 'anthropic',
          models: { anthropic: 'claude-test' },
          outputLanguage: opts.outputLanguage ?? 'interface'
        }
      }
    })
  )
  await initI18n(['en'])
  let listener: (e: AiJobEvent) => void = () => undefined
  let next = 0
  const bridge = {
    status: vi.fn(async () => ({
      enabled: ready,
      provider: 'anthropic' as const,
      model: 'claude-test',
      hasKey: {
        anthropic: true,
        gemini: false,
        openai: false,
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
  const ai = useAiStore()
  await ai.init()
  return {
    summary: useAiSummaryStore(),
    full: useFullArticleStore(),
    ai,
    bridge,
    emit: (e: AiJobEvent) => listener(e)
  }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('ai summary store: a run', () => {
  it('starts idle and invisible', async () => {
    const { summary } = await setup()
    expect(summary.stateFor('a1')).toMatchObject({
      phase: 'idle',
      output: '',
      meta: null,
      truncated: false,
      createdAt: null,
      error: null
    })
    expect(summary.visible('a1')).toBe(false)
  })

  it('goes loading, streaming, then done, keeping meta, output, truncated and the time', async () => {
    const { summary, bridge, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    expect(summary.stateFor('a1').phase).toBe('loading')
    expect(summary.visible('a1')).toBe(true)
    await settle()
    expect(bridge.start).toHaveBeenCalledWith({
      kind: 'summary',
      args: { articleId: 'a1', text: 'feed', language: 'en' }
    })
    emit({ jobId: 'j1', type: 'meta', meta })
    expect(summary.stateFor('a1').meta).toEqual(meta)
    expect(summary.stateFor('a1').phase).toBe('loading')
    emit({ jobId: 'j1', type: 'delta', text: 'Lead sentence.\n\n- Po' })
    expect(summary.stateFor('a1').phase).toBe('streaming')
    emit({ jobId: 'j1', type: 'delta', text: 'int one\n' })
    expect(summary.stateFor('a1').output).toBe('Lead sentence.\n\n- Point one\n')
    emit({ jobId: 'j1', type: 'done', truncated: true })
    const state = summary.stateFor('a1')
    expect(state).toMatchObject({ phase: 'done', truncated: true, error: null })
    expect(Number.isNaN(Date.parse(state.createdAt ?? ''))).toBe(false)
  })

  it('ignores an invalid meta', async () => {
    const { summary, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    emit({ jobId: 'j1', type: 'meta', meta: { nonsense: true } })
    expect(summary.stateFor('a1').meta).toBeNull()
    expect(summary.stateFor('a1').phase).toBe('loading')
  })

  it('sends "article" as the language when the setting says so', async () => {
    const a = article('a1')
    const first = await setup({ outputLanguage: 'article' })
    first.summary.press(a)
    await settle()
    expect(first.bridge.start.mock.calls[0][0].args).toMatchObject({ language: 'article' })
  })

  it('reads full text when the article shows its full text, feed text otherwise', async () => {
    const { summary, full, bridge } = await setup()
    const withFull = article('a1', { contentHtml: shortHtml, fullContentHtml: longHtml('F') })
    expect(full.showingFull(withFull)).toBe(true)
    summary.press(withFull)
    const feedShown = article('a2', { fullContentHtml: longHtml('F2') })
    full.toggle(feedShown) // back to feed text
    expect(full.showingFull(feedShown)).toBe(false)
    summary.press(feedShown)
    await settle()
    expect(bridge.start.mock.calls.map((c) => c[0].args)).toEqual([
      { articleId: 'a1', text: 'full', language: 'en' },
      { articleId: 'a2', text: 'feed', language: 'en' }
    ])
  })

  it('offers a summary from the text on screen', async () => {
    const { summary, full } = await setup()
    const a = article('a1', { contentHtml: shortHtml, fullContentHtml: longHtml('F') })
    expect(summary.offer(a)).toBe('ready')
    full.toggle(a)
    expect(summary.offer(a)).toBe('needs-full')
    expect(summary.offer(article('a2', { contentHtml: shortHtml, url: '' }))).toBeNull()
  })

  it('does nothing for an article that offers no summary', async () => {
    const { summary, bridge } = await setup()
    const podcast = article('a1', {
      media: { kind: 'audio', src: 'https://example.com/a.mp3', type: 'audio/mpeg', durationSec: 0 }
    })
    summary.press(podcast)
    const tooShort = article('a2', { contentHtml: shortHtml, url: '' }) // and nothing to fetch
    summary.press(tooShort)
    await settle()
    expect(bridge.start).not.toHaveBeenCalled()
    expect(summary.stateFor('a1').phase).toBe('idle')
    expect(summary.stateFor('a2').phase).toBe('idle')
  })

  it('stop cancels, keeps the text and meta, and ignores later events', async () => {
    const { summary, bridge, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    emit({ jobId: 'j1', type: 'meta', meta })
    emit({ jobId: 'j1', type: 'delta', text: 'Partial lead' })
    summary.stop('a1')
    expect(bridge.cancel).toHaveBeenCalledWith('j1')
    emit({ jobId: 'j1', type: 'delta', text: ' more' })
    emit({ jobId: 'j1', type: 'done' })
    expect(summary.stateFor('a1')).toMatchObject({
      phase: 'stopped',
      output: 'Partial lead',
      meta
    })
    expect(summary.visible('a1')).toBe(true)
  })

  it('stop before the job has an id cancels it as soon as it does', async () => {
    const { summary, bridge } = await setup()
    let started: (r: { ok: true; jobId: string }) => void = () => undefined
    bridge.start.mockImplementationOnce(() => new Promise((resolve) => (started = resolve)))
    const a = article('a1')
    summary.press(a)
    await settle()
    summary.stop('a1')
    expect(bridge.cancel).not.toHaveBeenCalled()
    started({ ok: true, jobId: 'late' })
    await settle()
    expect(bridge.cancel).toHaveBeenCalledWith('late')
    expect(summary.stateFor('a1').phase).toBe('stopped')
  })

  it('an error event keeps the partial text', async () => {
    const { summary, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    emit({ jobId: 'j1', type: 'delta', text: 'partial' })
    emit({ jobId: 'j1', type: 'error', error: { code: 'ai-quota' } })
    expect(summary.stateFor('a1')).toMatchObject({
      phase: 'error',
      output: 'partial',
      error: { code: 'ai-quota' }
    })
  })

  it('a start that fails ends in error with its code', async () => {
    const { summary, bridge } = await setup()
    bridge.start.mockResolvedValue({ ok: false, error: { code: 'ai-no-key' } })
    const a = article('a1')
    summary.press(a)
    await settle()
    expect(summary.stateFor('a1')).toMatchObject({ phase: 'error', error: { code: 'ai-no-key' } })
  })

  it('a start that rejects ends in error, not loading forever', async () => {
    const { summary, bridge } = await setup()
    bridge.start.mockRejectedValue(new Error('bridge gone'))
    const a = article('a1')
    summary.press(a)
    await settle()
    expect(summary.stateFor('a1')).toMatchObject({
      phase: 'error',
      error: { code: 'check-failed' }
    })
  })

  it('ignores events for an unknown job', async () => {
    const { summary, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    emit({ jobId: 'nope', type: 'delta', text: 'x' })
    emit({ jobId: 'nope', type: 'done' })
    expect(summary.stateFor('a1')).toMatchObject({ phase: 'loading', output: '' })
  })

  it('runs survive switching articles, and each event lands only on its own article', async () => {
    const { summary, emit } = await setup()
    const a = article('a1')
    const b = article('a2')
    summary.press(a)
    await settle()
    // The reader moves on to another article and summarises that one too.
    summary.press(b)
    await settle()
    emit({ jobId: 'j1', type: 'delta', text: 'one' })
    emit({ jobId: 'j2', type: 'delta', text: 'two' })
    emit({ jobId: 'j1', type: 'done' })
    expect(summary.stateFor('a1')).toMatchObject({ phase: 'done', output: 'one' })
    expect(summary.stateFor('a2')).toMatchObject({ phase: 'streaming', output: 'two' })
  })
})

describe('ai summary store: hide and show', () => {
  it('press hides and shows a summary for the session; a hidden run keeps running', async () => {
    const { summary, bridge, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    emit({ jobId: 'j1', type: 'delta', text: 'Lead' })
    summary.press(a)
    expect(summary.visible('a1')).toBe(false)
    expect(bridge.cancel).not.toHaveBeenCalled()
    emit({ jobId: 'j1', type: 'delta', text: ' more' })
    emit({ jobId: 'j1', type: 'done' })
    expect(summary.stateFor('a1')).toMatchObject({ phase: 'done', output: 'Lead more' })
    expect(summary.visible('a1')).toBe(false)
    summary.press(a)
    expect(summary.visible('a1')).toBe(true)
    expect(bridge.start).toHaveBeenCalledTimes(1)
  })

  it('a saved summary hides and shows without a new job', async () => {
    const { summary, bridge } = await setup()
    bridge.summaryFor.mockResolvedValue(record())
    await summary.load('a1')
    const a = article('a1')
    expect(summary.visible('a1')).toBe(true)
    summary.press(a)
    expect(summary.visible('a1')).toBe(false)
    summary.press(a)
    expect(summary.visible('a1')).toBe(true)
    expect(bridge.start).not.toHaveBeenCalled()
  })
})

describe('ai summary store: load', () => {
  it('reads the saved summary once per session as done, with no job', async () => {
    const { summary, bridge } = await setup()
    bridge.summaryFor.mockResolvedValue(record({ text: 'full', trimmed: true, truncated: true }))
    await summary.load('a1')
    await summary.load('a1')
    expect(bridge.summaryFor).toHaveBeenCalledTimes(1)
    expect(bridge.summaryFor).toHaveBeenCalledWith('a1')
    expect(bridge.start).not.toHaveBeenCalled()
    expect(summary.stateFor('a1')).toEqual({
      phase: 'done',
      output: 'Saved lead.\n\n- One\n- Two\n- Three\n',
      meta: { ...meta, text: 'full', trimmed: true },
      truncated: true,
      createdAt: '2026-12-02T08:00:00Z',
      error: null
    })
    expect(summary.visible('a1')).toBe(true)
  })

  it('leaves the article idle when nothing is saved, and does not ask again', async () => {
    const { summary, bridge } = await setup()
    await summary.load('a1')
    await summary.load('a1')
    expect(bridge.summaryFor).toHaveBeenCalledTimes(1)
    expect(summary.stateFor('a1').phase).toBe('idle')
  })

  it('reads nothing while AI is not ready', async () => {
    const { summary, bridge } = await setup({ ready: false })
    await summary.load('a1')
    expect(bridge.summaryFor).not.toHaveBeenCalled()
    expect(summary.stateFor('a1').phase).toBe('idle')
  })

  it('a failed read counts as none, is logged, and is tried again on the next open', async () => {
    const { summary, bridge } = await setup()
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    bridge.summaryFor.mockRejectedValueOnce(new Error('ipc gone'))
    await summary.load('a1')
    expect(summary.stateFor('a1').phase).toBe('idle')
    expect(log).toHaveBeenCalled()
    bridge.summaryFor.mockResolvedValue(record())
    await summary.load('a1')
    expect(summary.stateFor('a1').phase).toBe('done')
  })

  it('does not replace a running summary', async () => {
    const { summary, bridge, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    emit({ jobId: 'j1', type: 'delta', text: 'new' })
    bridge.summaryFor.mockResolvedValue(record())
    await summary.load('a1')
    expect(summary.stateFor('a1')).toMatchObject({ phase: 'streaming', output: 'new' })
  })

  it('a read that lands after a run started leaves the run alone', async () => {
    const { summary, bridge } = await setup()
    let resolveRead: (r: SummaryRecord | null) => void = () => undefined
    bridge.summaryFor.mockImplementationOnce(() => new Promise((r) => (resolveRead = r)))
    const loading = summary.load('a1')
    const a = article('a1')
    summary.press(a)
    resolveRead(record())
    await loading
    expect(summary.stateFor('a1').phase).toBe('loading')
  })

  it('does not replace a stopped summary', async () => {
    const { summary, bridge, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    emit({ jobId: 'j1', type: 'delta', text: 'part' })
    summary.stop('a1')
    bridge.summaryFor.mockResolvedValue(record())
    await summary.load('a1')
    expect(summary.stateFor('a1')).toMatchObject({ phase: 'stopped', output: 'part' })
  })

  it('a finished run counts as loaded, so its article isn’t read again', async () => {
    const { summary, bridge, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    emit({ jobId: 'j1', type: 'done' })
    await summary.load('a1')
    expect(bridge.summaryFor).not.toHaveBeenCalled()
  })
})

describe('ai summary store: excerpt-only articles', () => {
  const excerpt = (id = 'a1'): Article => article(id, { contentHtml: shortHtml })

  it('fetches the full article first, then starts with full text', async () => {
    const { summary, full, bridge } = await setup()
    const a = excerpt()
    summary.press(a)
    expect(summary.stateFor('a1').phase).toBe('fetching')
    expect(summary.visible('a1')).toBe(true)
    await settle()
    expect(fetchFullArticle).toHaveBeenCalledTimes(1)
    expect(full.stateFor('a1')).toBe('loading')
    expect(bridge.start).not.toHaveBeenCalled()
    answer(a.url, { ok: true, html: longHtml('Fetched') })
    await settle()
    expect(bridge.start).toHaveBeenCalledWith({
      kind: 'summary',
      args: { articleId: 'a1', text: 'full', language: 'en' }
    })
    expect(summary.stateFor('a1').phase).toBe('loading')
  })

  it('a failed fetch closes the block, starts nothing and leaves Full article’s error', async () => {
    const { summary, full, bridge } = await setup()
    const a = excerpt()
    summary.press(a)
    await settle()
    answer(a.url, { ok: false, error: { code: 'no-article' } })
    await settle()
    expect(summary.stateFor('a1').phase).toBe('idle')
    expect(summary.visible('a1')).toBe(false)
    expect(full.errorFor('a1')).toEqual({ code: 'no-article' })
    expect(bridge.start).not.toHaveBeenCalled()
  })

  it('a page with nothing more than the short feed text ends short, with no job', async () => {
    const { summary, full, bridge } = await setup()
    const a = excerpt()
    summary.press(a)
    await settle()
    answer(a.url, { ok: true, html: null })
    await settle()
    expect(full.stateFor('a1')).toBe('nothing-more')
    expect(summary.stateFor('a1').phase).toBe('short')
    expect(bridge.start).not.toHaveBeenCalled()
  })

  it('fetched text still too short ends short, with no job', async () => {
    const { summary, bridge } = await setup()
    const a = excerpt()
    summary.press(a)
    await settle()
    answer(a.url, { ok: true, html: '<p>Still short.</p>' })
    await settle()
    expect(summary.stateFor('a1').phase).toBe('short')
    expect(summary.visible('a1')).toBe(true)
    expect(bridge.start).not.toHaveBeenCalled()
  })

  it('stop while fetching closes the block, and the fetch landing starts nothing', async () => {
    const { summary, full, bridge } = await setup()
    const a = excerpt()
    summary.press(a)
    await settle()
    summary.stop('a1')
    expect(summary.stateFor('a1').phase).toBe('idle')
    expect(summary.visible('a1')).toBe(false)
    answer(a.url, { ok: true, html: longHtml('Fetched') })
    await settle()
    expect(bridge.start).not.toHaveBeenCalled()
    expect(bridge.cancel).not.toHaveBeenCalled()
    expect(summary.stateFor('a1').phase).toBe('idle')
    // Full article itself still lands.
    expect(full.fullHtmlFor(a)).toBe(longHtml('Fetched'))
  })

  it('stop then press again while the same fetch runs starts one job when it lands', async () => {
    const { summary, bridge } = await setup()
    const a = excerpt()
    summary.press(a)
    await settle()
    summary.stop('a1')
    summary.press(a)
    await settle()
    expect(fetchFullArticle).toHaveBeenCalledTimes(1)
    answer(a.url, { ok: true, html: longHtml('Fetched') })
    await settle()
    expect(bridge.start).toHaveBeenCalledTimes(1)
  })

  it('hiding while fetching keeps the block hidden when the summary starts', async () => {
    const { summary, bridge } = await setup()
    const a = excerpt()
    summary.press(a)
    await settle()
    summary.press(a)
    expect(summary.visible('a1')).toBe(false)
    answer(a.url, { ok: true, html: longHtml('Fetched') })
    await settle()
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(summary.stateFor('a1').phase).toBe('loading')
    expect(summary.visible('a1')).toBe(false)
  })
})

describe('ai summary store: again', () => {
  it('starts a new run after a saved summary, from the text shown', async () => {
    const { summary, bridge } = await setup()
    bridge.summaryFor.mockResolvedValue(record())
    await summary.load('a1')
    const a = article('a1')
    summary.again(a)
    expect(summary.stateFor('a1')).toMatchObject({ phase: 'loading', output: '', meta: null })
    await settle()
    expect(bridge.start).toHaveBeenCalledWith({
      kind: 'summary',
      args: { articleId: 'a1', text: 'feed', language: 'en' }
    })
  })

  it('starts again after a stop or an error', async () => {
    const { summary, bridge, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    summary.stop('a1')
    summary.again(a)
    await settle()
    emit({ jobId: 'j2', type: 'error', error: { code: 'ai-overloaded' } })
    summary.again(a)
    await settle()
    expect(bridge.start).toHaveBeenCalledTimes(3)
    expect(summary.stateFor('a1').phase).toBe('loading')
  })

  it('is ignored while a run is going or the full article is being fetched', async () => {
    const { summary, bridge } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    summary.again(a)
    const b = article('a2', { contentHtml: shortHtml })
    summary.press(b)
    summary.again(b)
    await settle()
    expect(bridge.start).toHaveBeenCalledTimes(1)
  })

  it('does nothing when the shown text is too short', async () => {
    const { summary, bridge } = await setup()
    bridge.summaryFor.mockResolvedValue(record())
    await summary.load('a1')
    const a = article('a1', { contentHtml: shortHtml })
    summary.again(a)
    await settle()
    expect(bridge.start).not.toHaveBeenCalled()
    expect(summary.stateFor('a1').phase).toBe('done')
  })
})

describe('ai summary store: treeFor', () => {
  it('leaves the unfinished last line out while streaming and includes it when done', async () => {
    const { summary, emit } = await setup()
    const a = article('a1')
    summary.press(a)
    await settle()
    emit({ jobId: 'j1', type: 'delta', text: 'Lead.\n\n- One\n- Tw' })
    expect(summary.treeFor('a1').tail).toBe('- Tw')
    expect(summary.treeFor('a1').points).toHaveLength(1)
    emit({ jobId: 'j1', type: 'done' })
    expect(summary.treeFor('a1').tail).toBe('')
    expect(summary.treeFor('a1').points).toHaveLength(2)
  })

  it('is empty for an unknown article', async () => {
    const { summary } = await setup()
    expect(summary.treeFor('none')).toEqual({ lead: [], points: [], tail: '' })
  })
})

describe('ai summary store: seedPreview', () => {
  it('sets each state with no bridge call', async () => {
    const { summary, bridge, full } = await setup()
    const phases = [
      'fetching',
      'loading',
      'streaming',
      'done',
      'stopped',
      'short',
      'error'
    ] as const
    for (const phase of phases) {
      summary.seedPreview(phase, phase)
      expect(summary.stateFor(phase).phase).toBe(phase)
      expect(summary.visible(phase)).toBe(true)
    }
    expect(summary.stateFor('fetching').meta).toBeNull()
    expect(summary.stateFor('short').meta).toBeNull()
    expect(summary.stateFor('streaming').output).not.toBe('')
    expect(summary.treeFor('streaming').tail).not.toBe('')
    expect(summary.treeFor('done').lead).toHaveLength(1)
    expect(summary.treeFor('done').points).toHaveLength(4)
    expect(summary.stateFor('done').meta).toMatchObject({ text: 'feed', provider: 'anthropic' })
    expect(summary.stateFor('error').error).toEqual({ code: 'ai-overloaded' })
    expect(bridge.start).not.toHaveBeenCalled()
    expect(bridge.summaryFor).not.toHaveBeenCalled()
    expect(full.stateFor('fetching')).toBe('idle')
  })

  it('sets truncated, trimmed, hidden and a given error code', async () => {
    const { summary } = await setup()
    summary.seedPreview('t', 'truncated')
    expect(summary.stateFor('t')).toMatchObject({ phase: 'done', truncated: true })
    summary.seedPreview('r', 'trimmed')
    expect(summary.stateFor('r')).toMatchObject({
      phase: 'done',
      meta: { text: 'full', trimmed: true }
    })
    summary.seedPreview('h', 'hidden')
    expect(summary.stateFor('h').phase).toBe('done')
    expect(summary.visible('h')).toBe(false)
    summary.seedPreview('e', { error: 'ai-quota' })
    expect(summary.stateFor('e')).toMatchObject({ phase: 'error', error: { code: 'ai-quota' } })
  })

  it('does nothing outside a development build', async () => {
    vi.stubEnv('DEV', false)
    const { summary } = await setup()
    summary.seedPreview('a1', 'done')
    summary.seedPreview('a1', 'hidden')
    expect(summary.stateFor('a1').phase).toBe('idle')
  })
})

describe('ai summary store: when main stops every job', () => {
  it('a running summary shows as stopped with its text, for each way it happens', async () => {
    const ways: ((ai: ReturnType<typeof useAiStore>) => unknown)[] = [
      (ai) => ai.chooseProvider('openai'),
      (ai) => ai.setEnabled(false),
      (ai) => ai.removeKey('anthropic')
    ]
    for (const way of ways) {
      const { summary, ai, emit } = await setup()
      summary.press(article('a1'))
      await settle()
      emit({ jobId: 'j1', type: 'delta', text: 'Part' })
      await way(ai)
      emit({ jobId: 'j1', type: 'delta', text: ' late' })
      expect(summary.stateFor('a1')).toMatchObject({ phase: 'stopped', output: 'Part' })
    }
  })

  it('leaves it running when only the model changes, or another provider’s key goes', async () => {
    const { summary, ai } = await setup()
    summary.press(article('a1'))
    await settle()
    ai.chooseModel('claude-other')
    await ai.removeKey('openai')
    expect(summary.stateFor('a1').phase).toBe('loading')
  })

  it('starts nothing for a full article still being fetched', async () => {
    const { summary, ai, bridge } = await setup()
    const short = article('a1', { contentHtml: shortHtml })
    summary.press(short)
    await settle()
    ai.chooseProvider('openai')
    answer(short.url, { ok: true, html: longHtml() } as FullArticleResult)
    await settle()
    expect(bridge.start).not.toHaveBeenCalled()
    expect(summary.stateFor('a1').phase).toBe('idle')
  })
})
