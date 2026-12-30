import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { NarrationEvent } from '@shared/ai/narration'
import type { AiJobEvent, AiResult } from '@shared/ai/types'
import type { Article, RavenApi } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { setBridge } from '@/lib/bridge/port'
import { useAiStore } from './ai'
import { useNarrationStore } from './narration'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

vi.mock('./saveNotice', () => ({
  reportSaveError: vi.fn(),
  reportLoadError: vi.fn(),
  reportLibraryProblem: vi.fn(),
  announceLibraryProblem: vi.fn()
}))

/** A stand-in for an <audio> element: jsdom has no media playback. */
class FakeAudio {
  static made: FakeAudio[] = []
  src = ''
  currentTime = 0
  playbackRate = 1
  defaultPlaybackRate = 1
  preservesPitch = false
  paused = true
  playResult: () => Promise<void> = () => Promise.resolve()
  private readonly listeners = new Map<string, Set<() => void>>()
  constructor() {
    FakeAudio.made.push(this)
  }
  addEventListener(type: string, listener: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(listener)
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener)
  }
  play(): Promise<void> {
    this.paused = false
    return this.playResult()
  }
  pause(): void {
    this.paused = true
  }
  removeAttribute(name: string): void {
    if (name === 'src') this.src = ''
  }
  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener()
  }
  finish(): void {
    this.paused = true
    this.emit('ended')
  }
}

const playing = (): FakeAudio | undefined => FakeAudio.made.find((a) => a.src !== '' && !a.paused)

let urlsMade = 0
const liveUrls = new Set<string>()
let revokedUrls = 0

beforeEach(() => {
  FakeAudio.made = []
  urlsMade = 0
  revokedUrls = 0
  liveUrls.clear()
  vi.stubGlobal('Audio', FakeAudio)
  Object.assign(URL, {
    createObjectURL: () => {
      const url = `blob:test/${++urlsMade}`
      liveUrls.add(url)
      return url
    },
    revokeObjectURL: (url: string) => {
      if (liveUrls.delete(url)) revokedUrls++
    }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  const u = URL as unknown as Record<string, unknown>
  delete u.createObjectURL
  delete u.revokeObjectURL
})

const text = (label: string): string => `<p>${label} ${'some words to read '.repeat(10)}</p>`

function article(id: string, over: Partial<Article> = {}): Article {
  return reactive({
    id,
    feedId: 'f1',
    title: `Title ${id}`,
    url: `https://example.com/${id}`,
    publishedAt: '2026-12-01T10:00:00Z',
    summary: '',
    contentHtml: text(id),
    ...over
  }) as Article
}

type AiBridge = RavenApi['ai']
type NarrationBridge = RavenApi['narration']

interface Setup {
  enabled?: boolean
  provider?: 'gemini' | 'anthropic'
  speed?: number
}

async function setup(opts: Setup = {}) {
  setActivePinia(createPinia())
  const settings = useSettingsStore()
  await settings.init(
    createMemoryBackend({
      settings: {
        ai: {
          enabled: opts.enabled ?? true,
          provider: opts.provider ?? 'gemini',
          models: { gemini: 'gemini-test', anthropic: 'claude-test' },
          narration: { voice: {}, speed: opts.speed ?? 1 }
        }
      }
    })
  )
  const ai: AiBridge = {
    status: vi.fn(async () => ({
      enabled: opts.enabled ?? true,
      provider: opts.provider ?? 'gemini',
      model: 'gemini-test',
      hasKey: {
        anthropic: true,
        gemini: true,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
      keychain: 'ok' as const
    })),
    setPrefs: vi.fn<AiBridge['setPrefs']>(async () => undefined),
    saveKey: vi.fn<AiBridge['saveKey']>(async () => ({ ok: true, models: [] })),
    removeKey: vi.fn<AiBridge['removeKey']>(async () => undefined),
    listModels: vi.fn<AiBridge['listModels']>(async () => ({ ok: true, models: [] })),
    test: vi.fn<AiBridge['test']>(async () => ({ ok: true, ms: 1 })),
    start: vi.fn<AiBridge['start']>(async () => ({ ok: true, jobId: 'j1' })),
    cancel: vi.fn<AiBridge['cancel']>(async () => undefined),
    digestLatest: vi.fn<AiBridge['digestLatest']>(async () => null),
    summaryFor: vi.fn<AiBridge['summaryFor']>(async () => null),
    onJob: vi.fn((cb: (e: AiJobEvent) => void) => (void cb, () => undefined))
  }
  let listener: ((e: NarrationEvent) => void) | null = null
  let next = 0
  const unsubscribe = vi.fn(() => {
    listener = null
  })
  const narration = {
    start: vi.fn<NarrationBridge['start']>(async () => ({ ok: true, id: `n${++next}` })),
    cancel: vi.fn<NarrationBridge['cancel']>(async () => undefined),
    cacheInfo: vi.fn<NarrationBridge['cacheInfo']>(async () => ({ bytes: 0 })),
    clearCache: vi.fn<NarrationBridge['clearCache']>(async () => ({ freed: 0 })),
    onEvent: vi.fn((cb: (e: NarrationEvent) => void) => {
      listener = cb
      return unsubscribe
    })
  } satisfies NarrationBridge
  setBridge({ ai, narration })
  const aiStore = useAiStore()
  await aiStore.init()
  const ui = useUiStore()
  return {
    store: useNarrationStore(),
    settings,
    ai: aiStore,
    ui,
    narration,
    unsubscribe,
    emit: (e: NarrationEvent) => listener?.(e),
    listening: () => listener !== null
  }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

const wav = (): Uint8Array => new Uint8Array([1, 2, 3, 4])
const meta = (id: string, over: Partial<Extract<NarrationEvent, { type: 'meta' }>> = {}) =>
  ({
    id,
    type: 'meta',
    provider: 'gemini',
    model: 'gemini-tts',
    voice: 'Kore',
    chunks: 2,
    truncated: false,
    ...over
  }) as const
const chunk = (id: string, index: number, seconds = 10): NarrationEvent => ({
  id,
  type: 'chunk',
  index,
  audio: wav(),
  seconds
})

/** Opens `a` in the reader and presses Listen on it, with the start answered. */
async function pressOn(s: Awaited<ReturnType<typeof setup>>, a: Article): Promise<void> {
  s.ui.selectedId = a.id
  await settle()
  s.store.press(a)
  await settle()
}

describe('narration store: a narration', () => {
  it('starts idle and closed', async () => {
    const { store } = await setup()
    expect(store.phase).toBe('idle')
    expect(store.open).toBe(false)
    expect(store.articleId).toBeNull()
  })

  it('press opens the dock in preparing at once and starts from the feed text', async () => {
    const s = await setup()
    const a = article('a1')
    s.ui.selectedId = 'a1'
    s.store.press(a)
    expect(s.store.open).toBe(true)
    expect(s.store.phase).toBe('preparing')
    expect(s.store.articleId).toBe('a1')
    expect(s.store.isOpenFor('a1')).toBe(true)
    await settle()
    expect(s.narration.start).toHaveBeenCalledWith({ articleId: 'a1', text: 'feed' })
    expect(s.listening()).toBe(true)
  })

  it('starts from the full text when the full article is shown', async () => {
    const s = await setup()
    await pressOn(s, article('a1', { fullContentHtml: text('full') }))
    expect(s.narration.start).toHaveBeenCalledWith({ articleId: 'a1', text: 'full' })
  })

  it('keeps meta and truncation from main', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(meta('n1', { truncated: true, chunks: 3 }))
    expect(s.store.meta).toEqual({ provider: 'gemini', model: 'gemini-tts', voice: 'Kore' })
    expect(s.store.truncated).toBe(true)
    expect(s.store.chunks).toBe(3)
    expect(s.store.phase).toBe('preparing')
  })

  it('plays on the first chunk and announces ready once', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    expect(s.store.announceReady).toBe(false)
    s.emit(meta('n1'))
    s.emit(chunk('n1', 0, 12))
    expect(s.store.phase).toBe('playing')
    expect(s.store.playing).toBe(true)
    expect(s.store.announceReady).toBe(true)
    expect(s.store.duration).toBe(12)
    expect(playing()).toBeDefined()
  })

  it('togglePlay pauses and plays', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(chunk('n1', 0))
    s.store.togglePlay()
    expect(s.store.phase).toBe('paused')
    expect(s.store.playing).toBe(false)
    expect(playing()).toBeUndefined()
    s.store.togglePlay()
    expect(s.store.phase).toBe('playing')
  })

  it('togglePlay does nothing before any audio', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.store.togglePlay()
    expect(s.store.phase).toBe('preparing')
    s.emit(chunk('n1', 0))
    expect(s.store.phase).toBe('playing')
  })

  it('a second press on the same article stops and closes', async () => {
    const s = await setup()
    const a = article('a1')
    await pressOn(s, a)
    s.emit(chunk('n1', 0))
    s.store.press(a)
    expect(s.store.phase).toBe('idle')
    expect(s.store.open).toBe(false)
    expect(s.narration.cancel).toHaveBeenCalledWith('n1')
    expect(s.unsubscribe).toHaveBeenCalled()
    expect(playing()).toBeUndefined()
  })

  it('a refused start shows its error', async () => {
    const s = await setup()
    s.narration.start.mockResolvedValueOnce({ ok: false, error: { code: 'needs-desktop' } })
    await pressOn(s, article('a1'))
    expect(s.store.phase).toBe('error')
    expect(s.store.error).toEqual({ code: 'needs-desktop' })
    expect(s.store.open).toBe(true)
  })

  it('a broken bridge counts as check-failed', async () => {
    const s = await setup()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    s.narration.start.mockRejectedValueOnce(new Error('gone'))
    await pressOn(s, article('a1'))
    expect(s.store.phase).toBe('error')
    expect(s.store.error).toEqual({ code: 'check-failed' })
  })

  it('ignores events with an unknown or empty id', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(chunk('other', 0))
    s.emit(chunk('', 0))
    s.emit({ id: '', type: 'error', error: { code: 'check-failed' } })
    expect(s.store.phase).toBe('preparing')
    expect(urlsMade).toBe(0)
  })

  it('ignores events of the previous narration after a new press', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(chunk('n1', 0))
    await pressOn(s, article('a2'))
    expect(s.narration.cancel).toHaveBeenCalledWith('n1')
    expect(s.store.articleId).toBe('a2')
    s.emit(chunk('n1', 1))
    s.emit({ id: 'n1', type: 'error', error: { code: 'timeout' } })
    expect(s.store.phase).toBe('preparing')
    expect(s.store.duration).toBe(0)
    s.emit(chunk('n2', 0))
    expect(s.store.phase).toBe('playing')
  })

  it('cancels a start that lands after the narration was stopped', async () => {
    const s = await setup()
    let answer: (r: AiResult<{ id: string }>) => void = () => undefined
    s.narration.start.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    s.ui.selectedId = 'a1'
    await settle()
    s.store.press(article('a1'))
    await settle()
    s.store.stop()
    answer({ ok: true, id: 'late' })
    await settle()
    expect(s.narration.cancel).toHaveBeenCalledWith('late')
    expect(s.store.phase).toBe('idle')
  })
})

describe('narration store: errors and retry', () => {
  it('an error mid-way keeps what arrived playable', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(meta('n1', { chunks: 3 }))
    s.emit(chunk('n1', 0))
    s.emit({ id: 'n1', type: 'error', error: { code: 'ai-rate-limit' }, index: 1 })
    expect(s.store.phase).toBe('error')
    expect(s.store.error).toEqual({ code: 'ai-rate-limit' })
    expect(s.store.failedIndex).toBe(1)
    expect(s.store.open).toBe(true)
    // The audio already here plays on and keeps its controls.
    expect(s.store.playing).toBe(true)
    expect(playing()).toBeDefined()
    s.store.togglePlay()
    expect(s.store.playing).toBe(false)
    expect(s.store.phase).toBe('error')
  })

  it('an error with no index fails at the first chunk not yet here', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(chunk('n1', 0))
    s.emit({ id: 'n1', type: 'error', error: { code: 'timeout' } })
    expect(s.store.failedIndex).toBe(1)
  })

  it('reaching the failed chunk does not show buffering', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(chunk('n1', 0))
    s.emit({ id: 'n1', type: 'error', error: { code: 'timeout' }, index: 1 })
    playing()!.finish()
    expect(s.store.buffering).toBe(false)
    expect(s.store.phase).toBe('error')
  })

  it('retry starts again with the same text and carries on from the failed chunk', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(meta('n1'))
    s.emit(chunk('n1', 0))
    s.emit({ id: 'n1', type: 'error', error: { code: 'timeout' }, index: 1 })
    playing()!.finish()
    const before = urlsMade
    s.store.retry()
    expect(s.store.error).toBeNull()
    expect(s.store.failedIndex).toBeNull()
    expect(s.store.phase).toBe('preparing')
    await settle()
    expect(s.narration.start).toHaveBeenLastCalledWith({ articleId: 'a1', text: 'feed' })
    s.emit(meta('n2'))
    // The cached first chunk comes again; the one already here is kept.
    s.emit(chunk('n2', 0))
    expect(urlsMade).toBe(before)
    s.emit(chunk('n2', 1, 5))
    expect(s.store.phase).toBe('playing')
    expect(s.store.position).toBe(10)
    expect(s.store.duration).toBe(15)
  })

  it('retry after a refused start starts again', async () => {
    const s = await setup()
    s.narration.start.mockResolvedValueOnce({ ok: false, error: { code: 'ai-auth' } })
    await pressOn(s, article('a1'))
    s.store.retry()
    await settle()
    expect(s.narration.start).toHaveBeenCalledTimes(2)
    expect(s.store.phase).toBe('preparing')
    s.emit(chunk('n1', 0))
    expect(s.store.phase).toBe('playing')
  })

  it('retry does nothing unless there is an error', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.store.retry()
    expect(s.narration.start).toHaveBeenCalledTimes(1)
  })

  it('a refused play() leaves the narration paused', async () => {
    const s = await setup()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await pressOn(s, article('a1'))
    const refusal = Object.assign(new Error('no'), { name: 'NotAllowedError' })
    for (const a of FakeAudio.made) a.playResult = () => Promise.reject(refusal)
    s.emit(chunk('n1', 0))
    await settle()
    expect(s.store.phase).toBe('paused')
  })
})

describe('narration store: playback', () => {
  it('is buffering, shown as preparing, while the next chunk is not here', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(chunk('n1', 0))
    playing()!.finish()
    expect(s.store.buffering).toBe(true)
    expect(s.store.phase).toBe('preparing')
    expect(s.store.position).toBe(10)
    s.emit(chunk('n1', 1))
    expect(s.store.buffering).toBe(false)
    expect(s.store.phase).toBe('playing')
  })

  it('done, then the end: paused, ended, and play restarts from the top', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(chunk('n1', 0, 4))
    s.emit({ id: 'n1', type: 'done' })
    expect(s.store.done).toBe(true)
    expect(s.store.phase).toBe('playing')
    playing()!.finish()
    expect(s.store.ended).toBe(true)
    expect(s.store.phase).toBe('paused')
    expect(s.store.position).toBe(4)
    expect(s.store.open).toBe(true)
    s.store.togglePlay()
    expect(s.store.phase).toBe('playing')
    expect(s.store.ended).toBe(false)
    expect(s.store.position).toBe(0)
  })

  it('skips across a chunk boundary and seeks', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(chunk('n1', 0))
    s.emit(chunk('n1', 1))
    playing()!.currentTime = 2
    s.store.skip(15)
    expect(s.store.position).toBe(17)
    s.store.skip(-15)
    expect(s.store.position).toBe(2)
    s.store.seek(12)
    expect(s.store.position).toBe(12)
  })

  it('follows the speed setting, with pitch kept', async () => {
    const s = await setup({ speed: 1.5 })
    await pressOn(s, article('a1'))
    expect(s.store.speed).toBe(1.5)
    s.emit(chunk('n1', 0))
    expect(playing()!.playbackRate).toBe(1.5)
    expect(playing()!.preservesPitch).toBe(true)
  })

  it('cycleSpeed steps through the speeds for this session only', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    s.emit(chunk('n1', 0))
    s.store.cycleSpeed()
    expect(s.store.speed).toBe(1.25)
    expect(playing()!.playbackRate).toBe(1.25)
    s.store.cycleSpeed()
    s.store.cycleSpeed()
    expect(s.store.speed).toBe(2)
    s.store.cycleSpeed()
    expect(s.store.speed).toBe(1)
    expect(s.settings.state.ai.narration.speed).toBe(1)
  })
})

describe('narration store: stopping', () => {
  async function playingOn(opts: Setup = {}) {
    const s = await setup(opts)
    await pressOn(s, article('a1'))
    s.emit(chunk('n1', 0))
    s.emit(chunk('n1', 1))
    return s
  }

  function expectStopped(s: Awaited<ReturnType<typeof setup>>): void {
    expect(s.store.phase).toBe('idle')
    expect(s.store.open).toBe(false)
    expect(s.narration.cancel).toHaveBeenCalledWith('n1')
    expect(s.unsubscribe).toHaveBeenCalled()
    expect(liveUrls.size).toBe(0)
    expect(playing()).toBeUndefined()
  }

  it('stops when another article is opened', async () => {
    const s = await playingOn()
    s.ui.selectedId = 'a2'
    await settle()
    expectStopped(s)
  })

  it('stops when the view leaves the reader', async () => {
    const s = await playingOn()
    s.ui.openSettings('ai')
    await settle()
    expectStopped(s)
  })

  it('stops when the source changes', async () => {
    const s = await playingOn()
    s.ui.source = { kind: 'feed', id: 'f2' }
    await settle()
    expectStopped(s)
  })

  it('stops when the account changes', async () => {
    const s = await playingOn()
    s.settings.state.account = 'other'
    await settle()
    expectStopped(s)
  })

  it('stops when AI is turned off', async () => {
    const s = await playingOn()
    s.settings.state.ai.enabled = false
    await settle()
    expectStopped(s)
  })

  it('stops when the provider can no longer speak', async () => {
    const s = await playingOn()
    s.settings.state.ai.provider = 'anthropic'
    await settle()
    expect(s.ai.ready).toBe(true)
    expectStopped(s)
  })

  it('stops when the store is disposed', async () => {
    const s = await playingOn()
    s.store.$dispose()
    expect(s.narration.cancel).toHaveBeenCalledWith('n1')
    expect(s.unsubscribe).toHaveBeenCalled()
    expect(liveUrls.size).toBe(0)
  })

  it('close stops, and stopping twice is safe', async () => {
    const s = await playingOn()
    s.store.close()
    s.store.stop()
    expectStopped(s)
    expect(s.narration.cancel).toHaveBeenCalledTimes(1)
    expect(s.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('clears the state on stop', async () => {
    const s = await playingOn()
    s.emit(meta('n1', { truncated: true }))
    s.store.stop()
    expect(s.store).toMatchObject({
      articleId: null,
      error: null,
      failedIndex: null,
      truncated: false,
      meta: null,
      chunks: null,
      position: 0,
      duration: 0,
      buffering: false,
      done: false,
      ended: false,
      playing: false,
      announceReady: false
    })
  })

  it('revokes every object URL after done and after stop', async () => {
    const s = await playingOn()
    s.emit({ id: 'n1', type: 'done' })
    playing()!.finish()
    playing()!.finish()
    expect(s.store.ended).toBe(true)
    expect(liveUrls.size).toBe(0)
    expect(revokedUrls).toBe(urlsMade)
    s.store.togglePlay()
    expect(liveUrls.size).toBeGreaterThan(0)
    s.store.stop()
    expect(liveUrls.size).toBe(0)
    expect(revokedUrls).toBe(urlsMade)
  })

  it('does not cancel a narration that already finished', async () => {
    const s = await playingOn()
    s.emit({ id: 'n1', type: 'done' })
    s.store.stop()
    expect(s.narration.cancel).not.toHaveBeenCalled()
  })

  it('subscribes once per narration and leaves no listener behind', async () => {
    const s = await setup()
    await pressOn(s, article('a1'))
    await pressOn(s, article('a2'))
    s.store.stop()
    expect(s.narration.onEvent).toHaveBeenCalledTimes(2)
    expect(s.unsubscribe).toHaveBeenCalledTimes(2)
    expect(s.listening()).toBe(false)
  })
})

describe('narration store: availability', () => {
  it('is ready for a text article with a provider that can speak', async () => {
    const { store } = await setup()
    expect(store.available(article('a1'))).toBe('ready')
  })

  it('is hidden when AI is not ready', async () => {
    const { store } = await setup({ enabled: false })
    expect(store.available(article('a1'))).toBe('hidden')
  })

  it('is hidden for podcasts and video', async () => {
    const { store } = await setup()
    const media = {
      kind: 'audio' as const,
      src: 'https://example.com/a.mp3',
      type: 'audio/mpeg',
      durationSec: 0
    }
    expect(store.available(article('a1', { media }))).toBe('hidden')
  })

  it('is hidden when there is no text to read', async () => {
    const { store } = await setup()
    expect(store.available(article('a1', { contentHtml: '<p> </p><img src="x">' }))).toBe('hidden')
  })

  it('is unsupported for a provider that cannot speak', async () => {
    const { store } = await setup({ provider: 'anthropic' })
    expect(store.available(article('a1'))).toBe('unsupported')
  })

  it('press does nothing when not ready', async () => {
    const s = await setup({ provider: 'anthropic' })
    await pressOn(s, article('a1'))
    expect(s.store.open).toBe(false)
    expect(s.narration.start).not.toHaveBeenCalled()
  })
})

describe('narration store: seedPreview', () => {
  const voiced = { provider: 'gemini', model: 'gemini-3.8-flash-tts', voice: 'Kore' } as const

  it('preparing opens the dock with nothing known yet', async () => {
    const { store, narration } = await setup()
    store.seedPreview('a1', 'preparing', voiced)
    expect(store).toMatchObject({ open: true, phase: 'preparing', articleId: 'a1', meta: null })
    expect(narration.start).not.toHaveBeenCalled()
    expect(narration.onEvent).not.toHaveBeenCalled()
  })

  it.each([
    ['playing', 'playing', true],
    ['paused', 'paused', false],
    ['buffering', 'preparing', true],
    ['truncated', 'playing', true],
    ['done', 'playing', true]
  ] as const)('%s shows phase %s with the voice and a position', async (state, phase, playing) => {
    const { store } = await setup()
    store.seedPreview('a1', state, voiced)
    expect(store).toMatchObject({ open: true, phase, playing, meta: voiced })
    expect(store.duration).toBeGreaterThan(store.position)
    expect(store.truncated).toBe(state === 'truncated')
    expect(store.done).toBe(state === 'done')
    expect(store.buffering).toBe(state === 'buffering')
  })

  it('error keeps the heard audio and names the error', async () => {
    const { store } = await setup()
    store.seedPreview('a1', 'error', voiced)
    expect(store).toMatchObject({ phase: 'error', error: { code: 'ai-rate-limit' } })
    expect(store.position).toBeGreaterThan(0)
    store.seedPreview('a1', 'error', voiced, { code: 'timeout' })
    expect(store.error).toEqual({ code: 'timeout' })
  })

  it('replaces a seeded state and does nothing outside a development build', async () => {
    const { store } = await setup()
    store.seedPreview('a1', 'playing', voiced)
    store.seedPreview('a1', 'preparing', voiced)
    expect(store.meta).toBeNull()
    store.stop()
    vi.stubEnv('DEV', false)
    try {
      store.seedPreview('a1', 'playing', voiced)
      expect(store.open).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
