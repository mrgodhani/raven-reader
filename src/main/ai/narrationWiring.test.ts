// @vitest-environment node
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NarrationEvent } from '../../shared/ai/narration'
import type { SummarySource } from '../../shared/ai/summary'
import { defaultAiPrefs, type AiPrefs } from '../../shared/ai/types'
import { narrationCacheKey } from './narration/cache'
import { createNarration, narrationArticles, narrationPrefsListener } from './narrationWiring'

const SOURCE: SummarySource = {
  title: 'The title',
  feedTitle: 'The feed',
  contentHtml: '<p>Feed text</p>',
  fullContentHtml: '<p>Full text</p>',
  hasMedia: false
}

const on = (): AiPrefs => ({ ...defaultAiPrefs(), enabled: true, provider: 'gemini' })
const off = (): AiPrefs => ({ ...on(), enabled: false })

describe('narrationArticles', () => {
  it('reads the full text when asked and saved', async () => {
    const read = narrationArticles(() => SOURCE)
    expect(await read('a1', 'full')).toStrictEqual({ title: 'The title', html: '<p>Full text</p>' })
  })

  it('reads the feed’s text when asked for it', async () => {
    const read = narrationArticles(() => SOURCE)
    expect(await read('a1', 'feed')).toStrictEqual({ title: 'The title', html: '<p>Feed text</p>' })
  })

  it('falls back to the feed’s text when the full text is missing or empty', async () => {
    for (const fullContentHtml of [null, '']) {
      const read = narrationArticles(() => ({ ...SOURCE, fullContentHtml }))
      expect(await read('a1', 'full')).toStrictEqual({
        title: 'The title',
        html: '<p>Feed text</p>'
      })
    }
  })

  it('answers null for an article that is gone, and passes the id through', async () => {
    const source = vi.fn((): SummarySource | null => null)
    expect(await narrationArticles(source)('gone', 'feed')).toBeNull()
    expect(source).toHaveBeenCalledExactlyOnceWith('gone')
  })
})

describe('narrationPrefsListener', () => {
  it('cancels every narration when AI is turned off', () => {
    const service = { cancelAll: vi.fn() }
    narrationPrefsListener(service)(off(), on())
    expect(service.cancelAll).toHaveBeenCalledOnce()
  })

  it('cancels nothing for any other change', () => {
    const service = { cancelAll: vi.fn() }
    const listen = narrationPrefsListener(service)
    listen(on(), off())
    listen({ ...on(), provider: 'openai' }, on())
    listen(off(), off())
    expect(service.cancelAll).not.toHaveBeenCalled()
  })
})

describe('createNarration', () => {
  let userData: string
  beforeEach(async () => {
    userData = await mkdtemp(join(tmpdir(), 'raven-narration-wiring-'))
  })
  afterEach(async () => {
    await rm(userData, { recursive: true, force: true })
  })

  it('keeps its cache in the narration folder under userData', async () => {
    const { handlers } = createNarration({
      userData,
      ai: { synthesize: vi.fn() },
      prefs: on,
      read: () => null,
      emit: () => {}
    })
    expect(await handlers.cacheInfo()).toStrictEqual({ bytes: 0 })
    const key = narrationCacheKey({ provider: 'gemini', model: 'm', voice: 'v', text: 't' })
    await mkdir(join(userData, 'narration'))
    await writeFile(join(userData, 'narration', `${key}.wav`), new Uint8Array(10))
    expect(await handlers.cacheInfo()).toStrictEqual({ bytes: 10 })
    expect(await handlers.clearCache()).toStrictEqual({ freed: 10 })
    expect(await readdir(join(userData, 'narration'))).toStrictEqual([])
  })

  it('sends every event through the rebuild, so nothing else rides along', async () => {
    const sent: NarrationEvent[] = []
    const { handlers } = createNarration({
      userData,
      ai: { synthesize: vi.fn() },
      prefs: off,
      read: () => null,
      emit: (event) => sent.push(event)
    })
    const started = await handlers.start({ articleId: 'a1', text: 'feed' })
    expect(started.ok).toBe(true)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    const id = started.ok ? started.id : ''
    expect(sent).toStrictEqual([{ id, type: 'error', error: { code: 'ai-off' } }])
  })

  it('hands out the service, so main can cancel what is running', async () => {
    const sent: NarrationEvent[] = []
    const { service, handlers } = createNarration({
      userData,
      ai: { synthesize: vi.fn() },
      prefs: off,
      read: () => null,
      emit: (event) => sent.push(event)
    })
    await handlers.start({ articleId: 'a1', text: 'feed' })
    service.cancelAll()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(sent).toStrictEqual([])
  })
})
