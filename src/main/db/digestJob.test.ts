// @vitest-environment node
// The Catch-up digest end to end in the main process: the real jobs runner, the real `digest` kind
// over the real queries on an in-memory library, and the real `ai:*` handlers, wired as `index.ts`
// wires them. Only the provider is fake. It lives here because only `src/main/db/` tests load the
// native module (`npm run test:db`).
import { describe, expect, it } from 'vitest'
import type { GenerateRequest, StreamStep } from '../ai/adapters/types'
import { createDigestKind } from '../ai/digestKind'
import { activeModel, aiPrefsListener, createAiHandlers, type AiHandlers } from '../ai/ipc'
import { createAiJobs } from '../ai/jobs'
import type { AiService } from '../ai/service'
import { MAX_DIGEST_ITEMS, type DigestMeta } from '../../shared/ai/digest'
import type { AiJobEvent, AiStatus } from '../../shared/ai/types'
import { contractFixture } from '../../shared/backendContract'
import type { LibraryState } from '../../shared/types'
import { latestDigest, saveDigest, unreadForDigest } from './digest'
import type { Db } from './index'
import { memoryDb } from './testing'
import { createSettingsMirror } from '../settings/mirror'
import { defaultMainSettings } from '../settings/testing'

const NOW = '2026-12-01T10:00:00.000Z'
const PIECES = ['# Rust and sound\n\n', '## Tools\n- Cargo grows up [1]\n', '- New episode [2]\n']

interface Rig {
  db: Db
  handlers: AiHandlers
  events: AiJobEvent[]
  calls: GenerateRequest[]
}

function rig(fixture: LibraryState): Rig {
  const db = memoryDb(fixture)
  const calls: GenerateRequest[] = []
  const status: AiStatus = {
    enabled: true,
    provider: 'openai',
    model: 'gpt-fake',
    hasKey: { anthropic: false, gemini: false, openai: true, openrouter: false },
    keychain: 'ok'
  }
  // Only what starting a job and reading a briefing use: the status and a streamed answer.
  const service = {
    status: async () => status,
    async *generate(req: GenerateRequest & { signal: AbortSignal }): AsyncGenerator<StreamStep> {
      calls.push({ system: req.system, input: req.input, maxOutputTokens: req.maxOutputTokens })
      for (const text of PIECES) yield { type: 'text', text }
      yield { type: 'end' }
    }
  } as unknown as AiService
  const events: AiJobEvent[] = []
  const jobs = createAiJobs({ generate: service.generate, emit: (e) => events.push(e) })
  jobs.register(
    'digest',
    createDigestKind({
      items: { unread: (args, limit) => unreadForDigest(db, args, limit) },
      store: { save: (key, row) => saveDigest(db, key, row) },
      active: async () => activeModel(await service.status()),
      now: () => new Date(NOW)
    })
  )
  // The AI preferences through main's settings mirror, from the defaults.
  const mirror = createSettingsMirror(defaultMainSettings())
  mirror.subscribe('ai', aiPrefsListener(service, jobs))
  const handlers = createAiHandlers(
    service,
    jobs,
    { prefs: () => mirror.get('ai'), set: (value) => mirror.set('ai', value) },
    { digestLatest: (request) => latestDigest(db, request) }
  )
  return { db, handlers, events, calls }
}

async function until(events: AiJobEvent[], type: AiJobEvent['type']): Promise<void> {
  for (let i = 0; i < 200 && !events.some((e) => e.type === type); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  expect(events.map((e) => e.type)).toContain(type)
}

describe('the digest job, end to end', () => {
  it('streams meta, text and done, then reads the saved briefing back', async () => {
    const r = rig(contractFixture())
    const started = await r.handlers.start({
      kind: 'digest',
      args: { account: 'local', source: { kind: 'all' }, language: 'en' }
    })
    expect(started.ok).toBe(true)
    const jobId = started.ok ? started.jobId : ''
    await until(r.events, 'done')

    // Every event is this job's, in order: meta, then the text, then done.
    expect(r.events.every((e) => e.jobId === jobId)).toBe(true)
    expect(r.events[0]?.type).toBe('meta')
    expect(r.events.at(-1)).toEqual({ jobId, type: 'done' })
    const middle = r.events.slice(1, -1)
    expect(middle.length).toBeGreaterThan(0)
    expect(middle.every((e) => e.type === 'delta')).toBe(true)
    expect(middle.map((e) => (e.type === 'delta' ? e.text : '')).join('')).toBe(PIECES.join(''))

    // The item table is the newest unread of the source, numbered from 1, as the query reads them.
    const { items: unread } = unreadForDigest(
      r.db,
      { account: 'local', source: { kind: 'all' } },
      MAX_DIGEST_ITEMS
    )
    const table = unread.map((s, i) => ({
      n: i + 1,
      id: s.id,
      feedId: s.feedId,
      title: s.title,
      publishedAt: s.publishedAt
    }))
    expect(table.map((i) => i.id)).toEqual([
      'f1:rust',
      'f2:ep12',
      'f2:ep11',
      'f3:quiet',
      'f1:old',
      'f3:note'
    ])
    const meta: DigestMeta = {
      items: table,
      sent: 6,
      total: 6,
      language: 'en',
      provider: 'openai',
      model: 'gpt-fake'
    }
    expect(r.events[0]).toEqual({ jobId, type: 'meta', meta })
    expect(r.calls).toHaveLength(1)

    // `done` comes only after the save, so the briefing is there to read at once.
    expect(
      await r.handlers.digestLatest({ account: 'local', source: { kind: 'all' } })
    ).toStrictEqual({
      items: table.map((i) => ({
        ...i,
        read: false,
        favourite: i.id === 'f1:rust',
        missing: false
      })),
      sent: 6,
      total: 6,
      language: 'en',
      provider: 'openai',
      model: 'gpt-fake',
      text: PIECES.join(''),
      newer: 0,
      truncated: false,
      createdAt: NOW
    })
  })

  it('a source with nothing unread sends meta with no items, then done, and saves nothing', async () => {
    const f = contractFixture()
    const r = rig({
      ...f,
      states: {
        ...f.states,
        'f3:quiet': { read: true, favourite: false },
        'f3:note': { read: true, favourite: false }
      }
    })
    const started = await r.handlers.start({
      kind: 'digest',
      args: { account: 'local', source: { kind: 'feed', id: 'f3' }, language: 'en' }
    })
    expect(started.ok).toBe(true)
    const jobId = started.ok ? started.jobId : ''
    await until(r.events, 'done')

    expect(r.events).toEqual([
      {
        jobId,
        type: 'meta',
        meta: {
          items: [],
          sent: 0,
          total: 0,
          language: 'en',
          provider: 'openai',
          model: 'gpt-fake'
        }
      },
      { jobId, type: 'done' }
    ])
    expect(r.calls).toEqual([])
    expect(
      await r.handlers.digestLatest({ account: 'local', source: { kind: 'feed', id: 'f3' } })
    ).toBeNull()
  })
})
