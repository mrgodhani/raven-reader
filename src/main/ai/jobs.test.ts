// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiJobEvent } from '../../shared/ai/types'
import type { StreamStep } from './adapters/types'
import { AiFailure } from './failure'
import type { AiTarget } from './target'
import { createAiJobs, textOf, type AiJobContext, type AiJobKind } from './jobs'

const TARGET: AiTarget = { provider: 'openai', model: 'm-1' }

async function* none(): AsyncGenerator<never> {
  yield* []
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** A kind whose runs the test steers: each run is a queue of pieces and a way to finish or fail. */
function steerable() {
  const runs = new Map<
    string,
    { push(t: string): void; end(): void; fail(e: unknown): void; ctx: AiJobContext }
  >()
  const kind: AiJobKind<{ id: string }> = {
    validate: (a) =>
      typeof (a as { id?: unknown })?.id === 'string' ? { id: (a as { id: string }).id } : null,
    target: (a) => a.id,
    run: (a, ctx) =>
      (async function* () {
        const queue: (string | { end: true } | { fail: unknown })[] = []
        let wake: (() => void) | null = null
        const poke = (): void => wake?.()
        runs.set(a.id, {
          ctx,
          push: (t) => (queue.push(t), poke()),
          end: () => (queue.push({ end: true }), poke()),
          fail: (e) => (queue.push({ fail: e }), poke())
        })
        for (;;) {
          while (queue.length === 0) {
            await new Promise<void>((resolve) => {
              wake = resolve
              ctx.signal.addEventListener('abort', () => resolve(), { once: true })
            })
            wake = null
            if (ctx.signal.aborted) return
          }
          const item = queue.shift() as string | { end: true } | { fail: unknown }
          if (typeof item === 'string') yield item
          else if ('end' in item) return
          else throw item.fail
        }
      })()
  }
  return { kind, runs }
}

function setup() {
  const events: AiJobEvent[] = []
  const s = steerable()
  const jobs = createAiJobs({
    target: () => TARGET,
    prepare: async () => null,
    generate: (() => none()) as never,
    emit: (e) => events.push(e),
    now: () => Date.now()
  })
  jobs.register('fake', s.kind)
  const start = (id: string): string => {
    const r = jobs.start({ kind: 'fake', args: { id } })
    if (!r.ok) throw new Error('refused')
    return r.jobId
  }
  const eventsOf = (jobId: string): AiJobEvent[] => events.filter((e) => e.jobId === jobId)
  return { events, jobs, start, eventsOf, ...s }
}

const tick = async (ms = 0): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms)
}

describe('starting jobs', () => {
  it('refuses unknown kinds and bad arguments with a coded error', () => {
    const { jobs } = setup()
    expect(jobs.start({ kind: 'nope', args: {} })).toEqual({
      ok: false,
      error: { code: 'check-failed' }
    })
    expect(jobs.start({ kind: 'fake', args: { id: 5 } })).toEqual({
      ok: false,
      error: { code: 'check-failed' }
    })
    expect(jobs.start({ kind: 'fake', args: null })).toEqual({
      ok: false,
      error: { code: 'check-failed' }
    })
    expect(jobs.start(null as never)).toEqual({ ok: false, error: { code: 'check-failed' } })
    expect(jobs.start({ kind: {} as never, args: {} })).toEqual({
      ok: false,
      error: { code: 'check-failed' }
    })
  })

  it('refuses when the kind’s own validator or target throws', () => {
    const jobs = createAiJobs({
      target: () => TARGET,
      prepare: async () => null,
      generate: (() => none()) as never,
      emit: () => undefined
    })
    jobs.register('bad', {
      validate: () => {
        throw new Error('boom')
      },
      target: () => 't',
      run: () => none()
    })
    expect(jobs.start({ kind: 'bad', args: {} })).toEqual({
      ok: false,
      error: { code: 'check-failed' }
    })
  })

  it('runs a job and emits its text and then done', async () => {
    const { start, runs, eventsOf } = setup()
    const id = start('a')
    await tick()
    runs.get('a')?.push('Hello')
    await tick()
    runs.get('a')?.end()
    await tick()
    expect(eventsOf(id)).toEqual([
      { jobId: id, type: 'delta', text: 'Hello' },
      { jobId: id, type: 'done' }
    ])
  })
})

describe('concurrency', () => {
  it('runs two at once and queues the rest in order', async () => {
    const { start, runs } = setup()
    start('a')
    start('b')
    start('c')
    start('d')
    await tick()
    expect([...runs.keys()]).toEqual(['a', 'b'])
    runs.get('b')?.end()
    await tick()
    expect([...runs.keys()]).toEqual(['a', 'b', 'c'])
    runs.get('a')?.end()
    await tick()
    expect([...runs.keys()]).toEqual(['a', 'b', 'c', 'd'])
  })

  it('joins a job for a target that is running or queued, returning the same id', async () => {
    const { start, runs, jobs } = setup()
    const a = start('a')
    start('b')
    const c = start('c')
    await tick()
    expect(start('a')).toBe(a)
    expect(start('c')).toBe(c)
    expect(runs.size).toBe(2)
    // After it finishes, the same target starts a new job.
    runs.get('a')?.end()
    await tick()
    const again = start('a')
    expect(again).not.toBe(a)
    jobs.cancelAll()
  })

  it('does not join across kinds that share a target string', () => {
    const events: AiJobEvent[] = []
    const jobs = createAiJobs({
      target: () => TARGET,
      prepare: async () => null,
      generate: (() => none()) as never,
      emit: (e) => events.push(e)
    })
    const kind = (): AiJobKind<string> => ({
      validate: (a) => (typeof a === 'string' ? a : null),
      target: (a) => a,
      run: () => none()
    })
    jobs.register('one', kind())
    jobs.register('two', kind())
    const a = jobs.start({ kind: 'one', args: 'x' })
    const b = jobs.start({ kind: 'two', args: 'x' })
    expect(a.ok && b.ok && a.jobId !== b.jobId).toBe(true)
  })
})

describe('coalescing', () => {
  it('sends at most one delta per 50 ms, and flushes before done', async () => {
    const { start, runs, eventsOf } = setup()
    const id = start('a')
    await tick()
    const run = runs.get('a')!
    run.push('a')
    await tick()
    expect(eventsOf(id)).toEqual([{ jobId: id, type: 'delta', text: 'a' }])
    // Many pieces inside the window arrive as one event at its end.
    for (const piece of ['b', 'c', 'd']) {
      run.push(piece)
      await tick(5)
    }
    expect(eventsOf(id)).toHaveLength(1)
    await tick(50)
    expect(eventsOf(id)).toEqual([
      { jobId: id, type: 'delta', text: 'a' },
      { jobId: id, type: 'delta', text: 'bcd' }
    ])
    run.push('e')
    await tick()
    run.push('f')
    run.end()
    await tick()
    const types = eventsOf(id).map((e) => e.type)
    expect(types.slice(-3)).toEqual(['delta', 'delta', 'done'])
    expect(
      eventsOf(id)
        .filter((e) => e.type === 'delta')
        .map((e) => (e as { text: string }).text)
        .join('')
    ).toBe('abcdef')
  })

  it('never emits two deltas for one job closer than 50 ms', async () => {
    const times: number[] = []
    const s = steerable()
    const jobs = createAiJobs({
      target: () => TARGET,
      prepare: async () => null,
      generate: (() => none()) as never,
      emit: (e) => e.type === 'delta' && times.push(Date.now())
    })
    jobs.register('fake', s.kind)
    jobs.start({ kind: 'fake', args: { id: 'a' } })
    await tick()
    for (let i = 0; i < 40; i++) {
      s.runs.get('a')?.push('x')
      await tick(7)
    }
    for (let i = 1; i < times.length; i++)
      expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(50)
    expect(times.length).toBeGreaterThan(3)
  })
})

describe('cancelling', () => {
  it('stops a running job with no error event, and sends nothing more', async () => {
    const { start, runs, eventsOf, jobs } = setup()
    const id = start('a')
    await tick()
    runs.get('a')?.push('kept')
    await tick()
    runs.get('a')?.push('buffered')
    jobs.cancel(id)
    runs.get('a')?.push('after')
    await tick(200)
    expect(eventsOf(id)).toEqual([{ jobId: id, type: 'delta', text: 'kept' }])
  })

  it('removes a queued job without ever running it, and starts the next', async () => {
    const { start, runs, jobs, eventsOf } = setup()
    start('a')
    start('b')
    const c = start('c')
    start('d')
    await tick()
    jobs.cancel(c)
    runs.get('a')?.end()
    await tick()
    expect([...runs.keys()]).toEqual(['a', 'b', 'd'])
    expect(eventsOf(c)).toEqual([])
  })

  it('lets the target start again after a cancel', async () => {
    const { start, jobs } = setup()
    const a = start('a')
    jobs.cancel(a)
    await tick()
    expect(start('a')).not.toBe(a)
  })

  it('starts a new run when the same target is started again before the cancelled one has unwound', async () => {
    const { start, runs, jobs, eventsOf } = setup()
    const a = start('a')
    await tick()
    jobs.cancel(a)
    const again = start('a')
    expect(again).not.toBe(a)
    await tick()
    runs.get('a')?.push('fresh')
    await tick(100)
    expect(eventsOf(again)).toEqual([{ jobId: again, type: 'delta', text: 'fresh' }])
  })

  it('cancelAll stops everything, running and queued', async () => {
    const { start, runs, jobs, events } = setup()
    start('a')
    start('b')
    start('c')
    await tick()
    jobs.cancelAll()
    await tick(200)
    expect(events).toEqual([])
    expect(runs.has('c')).toBe(false)
  })

  it('ignores an unknown id and a non-string', () => {
    const { jobs } = setup()
    expect(() => jobs.cancel('nope')).not.toThrow()
    expect(() => jobs.cancel(5 as never)).not.toThrow()
  })

  it('frees a slot when a running job is cancelled', async () => {
    const { start, runs, jobs } = setup()
    const a = start('a')
    start('b')
    start('c')
    await tick()
    jobs.cancel(a)
    await tick()
    expect(runs.has('c')).toBe(true)
  })
})

describe('failure', () => {
  it('emits a coded error, after flushing the text before it, and leaves other jobs running', async () => {
    const { start, runs, eventsOf, events } = setup()
    const a = start('a')
    const b = start('b')
    await tick()
    runs.get('a')?.push('partial')
    runs.get('b')?.push('fine')
    runs.get('a')?.fail(new AiFailure({ code: 'ai-quota' }))
    await tick()
    expect(eventsOf(a)).toEqual([
      { jobId: a, type: 'delta', text: 'partial' },
      { jobId: a, type: 'error', error: { code: 'ai-quota' } }
    ])
    runs.get('b')?.push('!')
    runs.get('b')?.end()
    await tick(60)
    expect(eventsOf(b).at(-1)).toEqual({ jobId: b, type: 'done' })
    expect(events.some((e) => e.jobId === b && e.type === 'error')).toBe(false)
  })

  it('turns an unknown throw into check-failed, with no message', async () => {
    const { start, runs, eventsOf } = setup()
    const id = start('a')
    await tick()
    runs.get('a')?.fail(new Error('secret detail'))
    await tick()
    expect(eventsOf(id)).toEqual([{ jobId: id, type: 'error', error: { code: 'check-failed' } }])
  })

  it('a failing emit does not stop the job', async () => {
    const s = steerable()
    let calls = 0
    const jobs = createAiJobs({
      target: () => TARGET,
      prepare: async () => null,
      generate: (() => none()) as never,
      emit: () => {
        calls += 1
        throw new Error('window destroyed')
      }
    })
    jobs.register('fake', s.kind)
    jobs.start({ kind: 'fake', args: { id: 'a' } })
    jobs.start({ kind: 'fake', args: { id: 'b' } })
    await tick()
    s.runs.get('a')?.push('x')
    s.runs.get('a')?.end()
    await tick()
    s.runs.get('b')?.end()
    await tick()
    expect(calls).toBe(3) // a: delta and done; b: done
  })
})

describe('meta events', () => {
  it('emits meta before any text, then deltas, then done', async () => {
    const { start, runs, eventsOf } = setup()
    const id = start('a')
    await tick()
    const run = runs.get('a')!
    run.ctx.emitMeta({ n: 1 })
    run.push('Hi')
    await tick()
    run.end()
    await tick()
    expect(eventsOf(id)).toEqual([
      { jobId: id, type: 'meta', meta: { n: 1 } },
      { jobId: id, type: 'delta', text: 'Hi' },
      { jobId: id, type: 'done' }
    ])
  })

  it('flushes pending text as a delta before the meta', async () => {
    const { start, runs, eventsOf } = setup()
    const id = start('a')
    await tick()
    const run = runs.get('a')!
    run.push('a')
    await tick()
    run.push('b')
    await tick(5)
    expect(eventsOf(id)).toHaveLength(1)
    run.ctx.emitMeta('m')
    expect(eventsOf(id)).toEqual([
      { jobId: id, type: 'delta', text: 'a' },
      { jobId: id, type: 'delta', text: 'b' },
      { jobId: id, type: 'meta', meta: 'm' }
    ])
    await tick(100)
    expect(eventsOf(id)).toHaveLength(3)
  })

  it('emits two metas in order, neither coalesced', async () => {
    const { start, runs, eventsOf } = setup()
    const id = start('a')
    await tick()
    const { ctx } = runs.get('a')!
    ctx.emitMeta(1)
    ctx.emitMeta(2)
    expect(eventsOf(id)).toEqual([
      { jobId: id, type: 'meta', meta: 1 },
      { jobId: id, type: 'meta', meta: 2 }
    ])
  })

  it('keeps coalescing deltas after a meta', async () => {
    const { start, runs, eventsOf } = setup()
    const id = start('a')
    await tick()
    const run = runs.get('a')!
    run.push('a')
    await tick()
    run.ctx.emitMeta('m')
    run.push('b')
    await tick()
    run.push('c')
    await tick(5)
    expect(eventsOf(id)).toHaveLength(2)
    await tick(60)
    expect(eventsOf(id).slice(2)).toEqual([{ jobId: id, type: 'delta', text: 'bc' }])
  })

  it('emits nothing after a cancel', async () => {
    const { start, runs, eventsOf, jobs } = setup()
    const id = start('a')
    await tick()
    const run = runs.get('a')!
    run.push('x')
    await tick()
    run.push('pending')
    jobs.cancel(id)
    run.ctx.emitMeta('late')
    await tick(200)
    expect(eventsOf(id)).toEqual([{ jobId: id, type: 'delta', text: 'x' }])
  })

  it('emits meta and then error when the job fails after it', async () => {
    const { start, runs, eventsOf } = setup()
    const id = start('a')
    await tick()
    const run = runs.get('a')!
    run.ctx.emitMeta('m')
    run.fail(new AiFailure({ code: 'ai-quota' }))
    await tick()
    expect(eventsOf(id)).toEqual([
      { jobId: id, type: 'meta', meta: 'm' },
      { jobId: id, type: 'error', error: { code: 'ai-quota' } }
    ])
  })

  it('tags each meta with its own job id', async () => {
    const { start, runs, eventsOf, events } = setup()
    const a = start('a')
    const b = start('b')
    await tick()
    runs.get('a')?.ctx.emitMeta('A')
    runs.get('b')?.ctx.emitMeta('B')
    runs.get('a')?.ctx.emitMeta('A2')
    expect(eventsOf(a)).toEqual([
      { jobId: a, type: 'meta', meta: 'A' },
      { jobId: a, type: 'meta', meta: 'A2' }
    ])
    expect(eventsOf(b)).toEqual([{ jobId: b, type: 'meta', meta: 'B' }])
    expect(events.map((e) => e.jobId)).toEqual([a, b, a])
  })
})

describe('truncation and textOf', () => {
  it('ends done with truncated when the kind marks it', async () => {
    const { start, runs, eventsOf } = setup()
    const id = start('a')
    await tick()
    runs.get('a')?.push('x')
    runs.get('a')?.ctx.markTruncated()
    runs.get('a')?.end()
    await tick()
    expect(eventsOf(id).at(-1)).toEqual({ jobId: id, type: 'done', truncated: true })
  })

  async function drain(
    steps: StreamStep[],
    ctx: Pick<AiJobContext, 'markTruncated'>
  ): Promise<string[]> {
    const out: string[] = []
    for await (const t of textOf(
      (async function* () {
        yield* steps
      })(),
      ctx
    ))
      out.push(t)
    return out
  }

  it('yields the text, marks a truncated end, and stops at the end', async () => {
    const mark = vi.fn()
    expect(
      await drain(
        [
          { type: 'text', text: 'a' },
          { type: 'text', text: 'b' },
          { type: 'end', truncated: true },
          { type: 'text', text: 'never' }
        ],
        { markTruncated: mark }
      )
    ).toEqual(['a', 'b'])
    expect(mark).toHaveBeenCalledOnce()
  })

  it('throws an AiFailure for an error step', async () => {
    await expect(
      drain(
        [
          { type: 'text', text: 'a' },
          { type: 'error', error: { code: 'ai-refused' } }
        ],
        { markTruncated: () => undefined }
      )
    ).rejects.toMatchObject({
      error: { code: 'ai-refused' }
    })
  })
})

describe('the target', () => {
  function rig(first: AiTarget | null) {
    let current = first
    const sent: AiTarget[] = []
    const prepared: AiTarget[] = []
    const s = steerable()
    const jobs = createAiJobs({
      target: () => current,
      prepare: async (target) => {
        prepared.push(target)
        return null
      },
      generate: (req) => {
        sent.push(req.target)
        return none()
      },
      emit: () => undefined
    })
    jobs.register('fake', s.kind)
    const start = (id: string): ReturnType<typeof jobs.start> =>
      jobs.start({ kind: 'fake', args: { id } })
    return { ...s, start, sent, prepared, change: (t: AiTarget | null) => (current = t) }
  }
  const request = { system: 'S', input: 'I', maxOutputTokens: 1 }

  it('is fixed when the job starts: every request goes there, whatever is chosen since', async () => {
    const r = rig(TARGET)
    r.start('a')
    await tick()
    const { ctx } = r.runs.get('a')!
    expect(ctx.target).toEqual(TARGET)
    r.change({ provider: 'gemini', model: 'm-2' })
    await ctx.prepare()
    ctx.generate({ ...request, signal: ctx.signal })
    // A retry asks again from the same job.
    ctx.generate({ ...request, signal: ctx.signal })
    expect(r.prepared).toEqual([TARGET])
    expect(r.sent).toEqual([TARGET, TARGET])
  })

  it('is the one from the start for a queued job too, not from when it began to run', async () => {
    const r = rig(TARGET)
    for (const id of ['a', 'b', 'c']) r.start(id)
    r.change({ provider: 'gemini', model: 'm-2' })
    await tick()
    expect(r.runs.has('c')).toBe(false)
    r.runs.get('a')?.end()
    await tick()
    expect(r.runs.get('c')?.ctx.target).toEqual(TARGET)
  })

  it('missing refuses the start as ai-no-key', () => {
    expect(rig(null).start('a')).toEqual({ ok: false, error: { code: 'ai-no-key' } })
  })
})

describe('models on this computer', () => {
  const LOCAL: AiTarget = { provider: 'ollama', model: 'm', address: 'http://127.0.0.1:11434' }

  it('run one at a time, and don’t hold up a hosted provider', async () => {
    let target = LOCAL
    const s = steerable()
    const jobs = createAiJobs({
      target: () => target,
      prepare: async () => null,
      generate: (() => none()) as never,
      emit: () => undefined
    })
    jobs.register('fake', s.kind)
    const start = (id: string): ReturnType<typeof jobs.start> =>
      jobs.start({ kind: 'fake', args: { id } })
    const running = (): string[] => [...s.runs.keys()]
    start('local-1')
    start('local-2')
    await tick()
    expect(running()).toEqual(['local-1'])
    target = TARGET
    start('hosted')
    await tick()
    expect(running()).toEqual(['local-1', 'hosted'])
    s.runs.get('hosted')!.end()
    await tick()
    expect(running()).not.toContain('local-2')
    s.runs.get('local-1')!.fail(new AiFailure({ code: 'ollama-failed' }))
    await tick()
    expect(running()).toContain('local-2')
  })
})
