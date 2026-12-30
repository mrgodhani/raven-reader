// @vitest-environment node
// The summary job end to end in the main process: the real jobs runner and the real `summary` kind
// over the real queries on an in-memory library, with a fake provider. It
// lives here because only `src/main/db/` tests load the native module (`npm run test:db`).
import { describe, expect, it } from 'vitest'
import type { GenerateRequest, StreamStep } from '../ai/adapters/types'
import { createAiJobs } from '../ai/jobs'
import { createSummaryKind } from '../ai/summaryKind'
import { contractFixture } from '../../shared/backendContract'
import type { AiJobEvent } from '../../shared/ai/types'
import { articleForSummary, saveSummary, summaryFor } from './summary'
import { memoryDb } from './testing'

const NOW = '2026-12-01T10:00:00.000Z'
const PIECES = ['- Cargo grows up\n', '- Tooling gets faster\n']

async function until(events: AiJobEvent[], type: AiJobEvent['type']): Promise<void> {
  for (let i = 0; i < 200 && !events.some((e) => e.type === type); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  expect(events.map((e) => e.type)).toContain(type)
}

function rig() {
  const fixture = contractFixture()
  const long = `<p>${'Cargo builds crates quickly and reliably. '.repeat(40)}</p>`
  const db = memoryDb({
    ...fixture,
    articles: fixture.articles.map((a) => (a.id === 'f1:rust' ? { ...a, contentHtml: long } : a))
  })
  const events: AiJobEvent[] = []
  const calls: GenerateRequest[] = []
  async function* generate(
    req: GenerateRequest & { signal: AbortSignal }
  ): AsyncGenerator<StreamStep> {
    calls.push({ system: req.system, input: req.input, maxOutputTokens: req.maxOutputTokens })
    for (const text of PIECES) yield { type: 'text', text }
    yield { type: 'end' }
  }
  const jobs = createAiJobs({
    target: () => ({ provider: 'openai', model: 'gpt-fake' }),
    prepare: async () => undefined,
    generate,
    emit: (e) => events.push(e)
  })
  jobs.register(
    'summary',
    createSummaryKind({
      articles: { read: (id) => articleForSummary(db, id) },
      store: { save: (record) => saveSummary(db, record) },
      now: () => new Date(NOW)
    })
  )
  return { db, jobs, events, calls }
}

describe('the summary job, end to end', () => {
  it('summarises a stored article and saves the result for summaryFor', async () => {
    const r = rig()
    expect(summaryFor(r.db, 'f1:rust')).toBeNull()
    const started = r.jobs.start({
      kind: 'summary',
      args: { articleId: 'f1:rust', text: 'feed', language: 'article' }
    })
    expect(started.ok).toBe(true)
    await until(r.events, 'done')

    expect(r.calls).toHaveLength(1)
    // `done` comes only after the save.
    expect(summaryFor(r.db, 'f1:rust')).toEqual({
      articleId: 'f1:rust',
      output: PIECES.join(''),
      text: 'feed',
      trimmed: false,
      truncated: false,
      provider: 'openai',
      model: 'gpt-fake',
      language: 'article',
      createdAt: NOW
    })
  })

  it('refuses an article with too little text, saving nothing', async () => {
    const r = rig()
    r.jobs.start({
      kind: 'summary',
      args: { articleId: 'f1:cafe', text: 'feed', language: 'article' }
    })
    await until(r.events, 'error')
    expect(r.calls).toEqual([])
    expect(summaryFor(r.db, 'f1:cafe')).toBeNull()
  })
})
