import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import type { DigestRecord } from '@shared/ai/digest'
import type { AiJobEvent } from '@shared/ai/types'
import type { RavenApi } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { setBridge } from '@/lib/bridge/port'
import { localDayRange } from '@/lib/time'
import { initI18n, resetI18nForTests } from '@/composables/useI18n'
import { useAiStore } from './ai'
import { useAiDigestStore } from './aiDigest'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

type Bridge = RavenApi['ai']

const feedSource = { kind: 'feed', id: 'f1' } as const
const allSource = { kind: 'all' } as const

const metaItems = (count: number) => ({
  items: Array.from({ length: count }, (_, i) => ({
    n: i + 1,
    id: `a${i + 1}`,
    feedId: 'f1',
    title: `Title ${i + 1}`,
    publishedAt: '2026-12-01T10:00:00Z'
  })),
  sent: count,
  total: count,
  language: 'en',
  provider: 'openai',
  model: 'm1'
})

const record = (over: Partial<DigestRecord> = {}): DigestRecord => ({
  items: [
    {
      n: 1,
      id: 'a1',
      feedId: 'f1',
      title: 'T1',
      publishedAt: '2026-12-01T10:00:00Z',
      read: true,
      favourite: false,
      missing: false
    },
    {
      n: 2,
      id: 'a2',
      feedId: 'f1',
      title: 'T2',
      publishedAt: '2026-12-01T10:00:00Z',
      read: false,
      favourite: true,
      missing: true
    }
  ],
  sent: 2,
  total: 2,
  language: 'en',
  provider: 'openai',
  model: 'm1',
  text: '## Topic\n- Point [1]\n',
  newer: 0,
  truncated: false,
  createdAt: '2026-12-02T08:00:00Z',
  ...over
})

async function setup(opts: { outputLanguage?: 'interface' | 'article'; language?: string } = {}) {
  setActivePinia(createPinia())
  resetI18nForTests()
  const settings = useSettingsStore()
  await settings.init(
    createMemoryBackend({
      settings: { ai: { outputLanguage: opts.outputLanguage ?? 'interface' } }
    })
  )
  if (opts.language) settings.state.language = opts.language as never
  await initI18n(['en'])
  let listener: (e: AiJobEvent) => void = () => undefined
  let next = 0
  const bridge = {
    status: vi.fn(async () => ({
      enabled: true,
      provider: null,
      model: null,
      hasKey: {
        anthropic: false,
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
  const library = useLibraryStore()
  const noteFlags = vi.spyOn(library, 'noteFlags')
  return {
    digest: useAiDigestStore(),
    ai,
    library,
    bridge,
    noteFlags,
    emit: (e: AiJobEvent) => listener(e)
  }
}

const tick = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

describe('ai digest store: open', () => {
  it('shows a running job without starting another', async () => {
    const { digest, bridge } = await setup()
    await digest.open(feedSource)
    await digest.open(feedSource)
    expect(bridge.start).toHaveBeenCalledTimes(1)
  })

  it('shows a saved briefing as done, with no start, and seeds library flags from live items', async () => {
    const { digest, bridge, noteFlags } = await setup()
    bridge.digestLatest.mockResolvedValue(record())
    const key = await digest.open(feedSource)
    const state = digest.stateByKey(key)
    expect(state.phase).toBe('done')
    expect(state.text).toContain('Point')
    expect(state.createdAt).toBe('2026-12-02T08:00:00Z')
    expect(bridge.start).not.toHaveBeenCalled()
    expect(noteFlags).toHaveBeenCalledWith([{ id: 'a1', read: true, favourite: false }])
  })

  it('reopening a finished briefing refreshes it from the saved row (newer count, missing articles)', async () => {
    const { digest, bridge } = await setup()
    bridge.digestLatest.mockResolvedValue(record())
    const key = await digest.open(feedSource)
    expect(digest.stateByKey(key).newer).toBe(0)
    bridge.digestLatest.mockResolvedValue(record({ newer: 4 }))
    await digest.open(feedSource)
    expect(digest.stateByKey(key).phase).toBe('done')
    expect(digest.stateByKey(key).newer).toBe(4)
    expect(bridge.start).not.toHaveBeenCalled()
  })

  it('builds when nothing is saved, with account, source and language', async () => {
    const { digest, bridge } = await setup({ language: 'de' })
    const key = await digest.open(feedSource)
    expect(bridge.start).toHaveBeenCalledWith({
      kind: 'digest',
      args: { account: 'local', source: feedSource, language: 'de' }
    })
    expect(digest.stateByKey(key).phase).toBe('loading')
    expect(digest.stateByKey(key).text).toBe('')
  })

  it('sends Today’s local day range, and "article" when the setting says so', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T12:00:00'))
    try {
      const { digest, bridge } = await setup({ outputLanguage: 'article' })
      await digest.open({ kind: 'today' })
      expect(bridge.start).toHaveBeenCalledWith({
        kind: 'digest',
        args: {
          account: 'local',
          source: { kind: 'today' },
          today: localDayRange(new Date()),
          language: 'article'
        }
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('maps a dev pseudo-locale to en', async () => {
    const { digest, bridge } = await setup({ language: 'en-XA' })
    await digest.open(feedSource)
    expect(bridge.start.mock.calls[0][0].args).toMatchObject({ language: 'en' })
  })

  it('a start that fails ends in error with its code', async () => {
    const { digest, bridge } = await setup()
    bridge.start.mockResolvedValue({ ok: false, error: { code: 'ai-no-key' } })
    const key = await digest.open(feedSource)
    expect(digest.stateByKey(key).phase).toBe('error')
    expect(digest.stateByKey(key).error).toEqual({ code: 'ai-no-key' })
  })

  it('a start that rejects ends in error, not loading forever', async () => {
    const { digest, bridge } = await setup()
    bridge.start.mockRejectedValue(new Error('bridge gone'))
    const key = await digest.open(feedSource)
    expect(digest.stateByKey(key).phase).toBe('error')
    expect(digest.stateByKey(key).error).toEqual({ code: 'check-failed' })
  })

  it('keeps the language a briefing was written in, from meta and from the saved record', async () => {
    const { digest, bridge, emit } = await setup()
    const key = await digest.open(feedSource)
    expect(digest.stateByKey(key).language).toBeNull()
    emit({ jobId: 'j1', type: 'meta', meta: { ...metaItems(1), language: 'de' } })
    expect(digest.stateByKey(key).language).toBe('de')
    bridge.digestLatest.mockResolvedValue(record({ language: 'article' }))
    const allKey = await digest.open(allSource)
    expect(digest.stateByKey(allKey).language).toBe('article')
  })

  it('drops a stopped state and rebuilds on the next open', async () => {
    const { digest, bridge } = await setup()
    const key = await digest.open(feedSource)
    digest.stop(key)
    await digest.open(feedSource)
    expect(bridge.start).toHaveBeenCalledTimes(2)
    expect(digest.stateByKey(key).phase).toBe('loading')
  })
})

describe('ai digest store: events', () => {
  it('goes idle, loading, streaming, then done from the saved record', async () => {
    const { digest, bridge, emit } = await setup()
    expect(digest.stateFor(feedSource).phase).toBe('idle')
    const key = await digest.open(feedSource)
    expect(digest.stateByKey(key).phase).toBe('loading')
    emit({ jobId: 'j1', type: 'meta', meta: metaItems(2) })
    expect(digest.stateByKey(key).items).toHaveLength(2)
    expect(digest.stateByKey(key).items[0]).toMatchObject({
      read: false,
      favourite: false,
      missing: false
    })
    expect(digest.stateByKey(key).phase).toBe('loading')
    emit({ jobId: 'j1', type: 'delta', text: '## Topic\n- Poi' })
    expect(digest.stateByKey(key).phase).toBe('streaming')
    emit({ jobId: 'j1', type: 'delta', text: 'nt [1]\n' })
    expect(digest.stateByKey(key).text).toBe('## Topic\n- Point [1]\n')
    bridge.digestLatest.mockResolvedValue(record({ text: 'saved text' }))
    emit({ jobId: 'j1', type: 'done' })
    await tick()
    expect(digest.stateByKey(key).phase).toBe('done')
    expect(digest.stateByKey(key).text).toBe('saved text')
  })

  it('done with no saved record keeps the streamed text and the truncated flag', async () => {
    const { digest, emit } = await setup()
    const key = await digest.open(feedSource)
    emit({ jobId: 'j1', type: 'delta', text: 'hello' })
    emit({ jobId: 'j1', type: 'done', truncated: true })
    await tick()
    const state = digest.stateByKey(key)
    expect(state).toMatchObject({ phase: 'done', text: 'hello', truncated: true })
  })

  it('an empty meta gives empty, and done leaves it empty', async () => {
    const { digest, emit, bridge } = await setup()
    const key = await digest.open(feedSource)
    emit({ jobId: 'j1', type: 'meta', meta: metaItems(0) })
    expect(digest.stateByKey(key).phase).toBe('empty')
    emit({ jobId: 'j1', type: 'done' })
    await tick()
    expect(digest.stateByKey(key).phase).toBe('empty')
    expect(bridge.digestLatest).toHaveBeenCalledTimes(1) // only the open check
  })

  it('a second meta replaces the first and clears text', async () => {
    const { digest, emit } = await setup()
    const key = await digest.open(feedSource)
    emit({ jobId: 'j1', type: 'meta', meta: metaItems(3) })
    emit({ jobId: 'j1', type: 'delta', text: 'partial' })
    emit({ jobId: 'j1', type: 'meta', meta: metaItems(2) })
    expect(digest.stateByKey(key).items).toHaveLength(2)
    expect(digest.stateByKey(key).text).toBe('')
    expect(digest.stateByKey(key).phase).toBe('loading')
  })

  it('an invalid meta is an error and cancels the job', async () => {
    const { digest, emit, bridge } = await setup()
    const key = await digest.open(feedSource)
    emit({ jobId: 'j1', type: 'meta', meta: { nonsense: true } })
    expect(digest.stateByKey(key).phase).toBe('error')
    expect(digest.stateByKey(key).error).toEqual({ code: 'check-failed' })
    expect(bridge.cancel).toHaveBeenCalledWith('j1')
  })

  it('stop keeps the text, cancels, and ignores later events', async () => {
    const { digest, emit, bridge } = await setup()
    const key = await digest.open(feedSource)
    emit({ jobId: 'j1', type: 'delta', text: 'abc' })
    digest.stop(key)
    expect(bridge.cancel).toHaveBeenCalledWith('j1')
    emit({ jobId: 'j1', type: 'delta', text: 'def' })
    emit({ jobId: 'j1', type: 'done' })
    await tick()
    expect(digest.stateByKey(key)).toMatchObject({ phase: 'stopped', text: 'abc' })
  })

  it('stop pressed before the job has an id cancels it as soon as it does', async () => {
    const { digest, bridge } = await setup()
    let started: (r: { ok: true; jobId: string }) => void = () => undefined
    bridge.start.mockImplementationOnce(() => new Promise((resolve) => (started = resolve)))
    const opening = digest.open(feedSource)
    await tick()
    const key = digest.keyFor(feedSource)
    expect(digest.stateByKey(key).phase).toBe('loading')
    digest.stop(key)
    expect(bridge.cancel).not.toHaveBeenCalled()
    started({ ok: true, jobId: 'late' })
    await opening
    // Otherwise the job would run on in main, spend the reader's tokens and save a briefing.
    expect(bridge.cancel).toHaveBeenCalledWith('late')
    expect(digest.stateByKey(key).phase).toBe('stopped')
  })

  it.each(['leaves the pane', 'builds again'])(
    'stop pressed before the job has an id still cancels it when the reader then %s',
    async (then) => {
      const { digest, bridge } = await setup()
      let started: (r: { ok: true; jobId: string }) => void = () => undefined
      bridge.start.mockImplementationOnce(() => new Promise((resolve) => (started = resolve)))
      const opening = digest.open(feedSource)
      await tick()
      const key = digest.keyFor(feedSource)
      digest.stop(key)
      if (then === 'builds again') await digest.again(key)
      else digest.release(key)
      started({ ok: true, jobId: 'late' })
      await opening
      expect(bridge.cancel).toHaveBeenCalledExactlyOnceWith('late')
    }
  )

  it('stop pressed before a start that then fails stays stopped, with no error', async () => {
    const { digest, bridge } = await setup()
    let started: (r: { ok: false; error: { code: 'ai-overloaded' } }) => void = () => undefined
    bridge.start.mockImplementationOnce(() => new Promise((resolve) => (started = resolve)))
    const opening = digest.open(feedSource)
    await tick()
    const key = digest.keyFor(feedSource)
    digest.stop(key)
    started({ ok: false, error: { code: 'ai-overloaded' } })
    await opening
    expect(digest.stateByKey(key)).toMatchObject({ phase: 'stopped', error: null })
  })

  it('an error event keeps the partial text', async () => {
    const { digest, emit } = await setup()
    const key = await digest.open(feedSource)
    emit({ jobId: 'j1', type: 'delta', text: 'partial' })
    emit({ jobId: 'j1', type: 'error', error: { code: 'ai-quota' } })
    expect(digest.stateByKey(key)).toMatchObject({
      phase: 'error',
      text: 'partial',
      error: { code: 'ai-quota' }
    })
  })

  it('ignores unknown job ids', async () => {
    const { digest, emit } = await setup()
    const key = await digest.open(feedSource)
    emit({ jobId: 'nope', type: 'delta', text: 'x' })
    expect(digest.stateByKey(key).text).toBe('')
  })

  it('two sources run side by side, each with only its own events, whatever is shown', async () => {
    const { digest, emit } = await setup()
    const a = await digest.open(feedSource)
    const b = await digest.open(allSource)
    emit({ jobId: 'j1', type: 'delta', text: 'one' })
    emit({ jobId: 'j2', type: 'delta', text: 'two' })
    expect(digest.stateByKey(a).text).toBe('one')
    expect(digest.stateByKey(b).text).toBe('two')
    expect(digest.stateFor(feedSource).phase).toBe('streaming')
  })
})

describe('ai digest store: show', () => {
  it('puts the source and the key it decides in the reading pane, then opens that briefing', async () => {
    const { digest, bridge } = await setup()
    const ui = useUiStore()
    const key = await digest.show(feedSource)
    expect(key).toBe(digest.keyFor(feedSource))
    expect(ui.catchUp).toEqual(feedSource)
    expect(ui.catchUpKey).toBe(key)
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(digest.stateByKey(key).phase).toBe('loading')
  })

  it('decides Today’s key from the day it is called on', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T23:50:00'))
    try {
      const { digest } = await setup()
      const ui = useUiStore()
      const today = { kind: 'today' } as const
      const first = await digest.show(today)
      vi.setSystemTime(new Date('2026-12-05T00:05:00'))
      const second = await digest.show(today)
      expect(second).not.toBe(first)
      expect(ui.catchUpKey).toBe(second)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ai digest store: again and release', () => {
  it('again builds even when a saved briefing is shown', async () => {
    const { digest, bridge } = await setup()
    bridge.digestLatest.mockResolvedValue(record())
    const key = await digest.open(feedSource)
    expect(digest.stateByKey(key).phase).toBe('done')
    await digest.again(key)
    expect(bridge.start).toHaveBeenCalledTimes(1)
    expect(digest.stateByKey(key).phase).toBe('loading')
  })

  it('again rebuilds the briefing it is given from its own request: Today keeps its day past midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T23:50:00'))
    try {
      const { digest, bridge } = await setup()
      bridge.digestLatest.mockResolvedValue(record())
      const key = await digest.open({ kind: 'today' })
      const day = localDayRange(new Date())
      vi.setSystemTime(new Date('2026-12-05T00:05:00'))
      expect(await digest.again(key)).toBe(key)
      expect(bridge.start).toHaveBeenCalledWith({
        kind: 'digest',
        args: { account: 'local', source: { kind: 'today' }, today: day, language: 'en' }
      })
      expect(digest.stateByKey(key).phase).toBe('loading')
    } finally {
      vi.useRealTimers()
    }
  })

  it('again does nothing for a briefing it doesn’t hold', async () => {
    const { digest, bridge } = await setup()
    await digest.again('no such key')
    expect(bridge.start).not.toHaveBeenCalled()
  })

  it('release drops stopped and error but not done', async () => {
    const { digest, emit, bridge } = await setup()
    const key = await digest.open(feedSource)
    digest.stop(key)
    digest.release(key)
    expect(digest.stateByKey(key).phase).toBe('idle')

    await digest.open(feedSource)
    emit({ jobId: 'j2', type: 'error', error: { code: 'ai-quota' } })
    digest.release(key)
    expect(digest.stateByKey(key).phase).toBe('idle')

    bridge.digestLatest.mockResolvedValue(record())
    await digest.open(feedSource)
    // the earlier open at j2 was released, so this one found the saved row
    expect(digest.stateByKey(key).phase).toBe('done')
    digest.release(key)
    expect(digest.stateByKey(key).phase).toBe('done')
  })
})

describe('ai digest store: derived helpers', () => {
  async function withText(text: string, complete = true) {
    const ctx = await setup()
    const key = await ctx.digest.open(feedSource)
    ctx.emit({ jobId: 'j1', type: 'meta', meta: metaItems(4) })
    ctx.emit({ jobId: 'j1', type: 'delta', text })
    if (complete) {
      ctx.emit({ jobId: 'j1', type: 'done' })
      await tick()
    }
    return { ...ctx, key }
  }

  it('treeFor leaves an unfinished last line out while streaming and includes it when done', async () => {
    const streaming = await withText('## T\n- A [1]\n- B [2]', false)
    expect(streaming.digest.treeFor(streaming.key).tail).toBe('- B [2]')
    const done = await withText('## T\n- A [1]\n- B [2]')
    expect(done.digest.treeFor(done.key).tail).toBe('')
    expect(done.digest.treeFor(done.key).blocks).toHaveLength(1)
  })

  it('coveredUnreadIds lists cited, unread items only', async () => {
    const { digest, key, library } = await withText('## T\n- A [1]\n- B [2]\n')
    library.setRead('a2', true)
    expect(digest.coveredUnreadIds(key)).toEqual(['a1'])
  })

  it('coveredUnreadIds leaves out a cited article that is no longer in the library', async () => {
    const { digest, bridge } = await setup()
    // Item 2 is cited but missing: "Mark n covered as read" must not count it.
    bridge.digestLatest.mockResolvedValue(record({ text: '## T\n- A [1][2]\n' }))
    const key = await digest.open(feedSource)
    useLibraryStore().setRead('a1', false)
    expect(digest.coveredUnreadIds(key)).toEqual(['a1'])
  })

  it('markCoveredRead marks them and undo restores them', async () => {
    const { digest, key, library } = await withText('## T\n- A [1]\n- B [3]\n')
    const { count, undo } = digest.markCoveredRead(key)
    expect(count).toBe(2)
    expect(library.stateFor('a1').read).toBe(true)
    expect(library.stateFor('a3').read).toBe(true)
    expect(library.stateFor('a2').read).toBe(false)
    undo()
    expect(library.stateFor('a1').read).toBe(false)
    expect(library.stateFor('a3').read).toBe(false)
  })

  it('uncoveredItems are the items no point cites', async () => {
    const { digest, key } = await withText('## T\n- A [1]\n- B [3]\n')
    expect(digest.uncoveredItems(key).map((i) => i.id)).toEqual(['a2', 'a4'])
  })
})

describe('ai digest store: when main stops every job', () => {
  it('running briefings show as stopped with their text, and finished ones stay', async () => {
    const { digest, ai, bridge, emit } = await setup()
    ai.chooseProvider('anthropic')
    bridge.digestLatest.mockResolvedValueOnce(record())
    const saved = await digest.open(allSource)
    const key = await digest.open(feedSource)
    emit({ jobId: 'j1', type: 'meta', meta: metaItems(2) })
    emit({ jobId: 'j1', type: 'delta', text: 'Part' })
    ai.chooseProvider('openai')
    expect(digest.stateByKey(key)).toMatchObject({ phase: 'stopped', text: 'Part' })
    expect(digest.stateByKey(saved).phase).toBe('done')
  })
})
