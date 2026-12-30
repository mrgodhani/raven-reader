import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiJob, AiJobEvent, AiResult } from '@shared/ai/types'
import {
  createAiRuns,
  fixedInAiSettings,
  isRunning,
  maybeFixedInAiSettings,
  type AiRunEvent
} from './aiRuns'

const job: AiJob = { kind: 'summary', args: {} }

function setup() {
  const listeners = new Set<(event: AiJobEvent) => void>()
  let next = 0
  const ai = {
    start: vi.fn<(job: AiJob) => Promise<AiResult<{ jobId: string }>>>(async () => ({
      ok: true,
      jobId: `j${++next}`
    })),
    cancel: vi.fn(async () => undefined),
    onJob: vi.fn((listener: (event: AiJobEvent) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    })
  }
  const seen: AiRunEvent[] = []
  return {
    ai,
    runs: createAiRuns(ai),
    seen,
    on: (event: AiRunEvent) => void seen.push(event),
    emit: (event: AiJobEvent) => listeners.forEach((listener) => listener(event))
  }
}

/** A start whose answer the test gives when it likes. */
function slowStart(ai: ReturnType<typeof setup>['ai']) {
  let answer: (result: AiResult<{ jobId: string }>) => void = () => undefined
  ai.start.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
  return (result: AiResult<{ jobId: string }>) => answer(result)
}

afterEach(() => vi.restoreAllMocks())

describe('createAiRuns', () => {
  it('starts the job and passes on its events, without the job id', async () => {
    const { ai, runs, on, seen, emit } = setup()
    await runs.begin('a', job, on)
    expect(ai.start).toHaveBeenCalledWith(job)
    emit({ jobId: 'j1', type: 'meta', meta: { x: 1 } })
    emit({ jobId: 'j1', type: 'delta', text: 'hi' })
    emit({ jobId: 'j1', type: 'done', truncated: true })
    expect(seen).toEqual([
      { type: 'meta', meta: { x: 1 } },
      { type: 'delta', text: 'hi' },
      { type: 'done', truncated: true }
    ])
  })

  it('listens once however many runs begin, and not before the first', async () => {
    const { ai, runs, on } = setup()
    expect(ai.onJob).not.toHaveBeenCalled()
    await runs.begin('a', job, on)
    await runs.begin('b', job, on)
    expect(ai.onJob).toHaveBeenCalledTimes(1)
  })

  it('gives each run only its own events, and none for an unknown job', async () => {
    const { runs, emit } = setup()
    const a: AiRunEvent[] = []
    const b: AiRunEvent[] = []
    await runs.begin('a', job, (e) => void a.push(e))
    await runs.begin('b', job, (e) => void b.push(e))
    emit({ jobId: 'j2', type: 'delta', text: 'two' })
    emit({ jobId: 'nope', type: 'delta', text: 'x' })
    expect(a).toEqual([])
    expect(b).toEqual([{ type: 'delta', text: 'two' }])
  })

  it.each([
    { type: 'done' as const },
    { type: 'error' as const, error: { code: 'ai-quota' as const } }
  ])('hears nothing more after $type', async (last) => {
    const { runs, on, seen, emit } = setup()
    await runs.begin('a', job, on)
    emit({ jobId: 'j1', ...last })
    emit({ jobId: 'j1', type: 'delta', text: 'late' })
    expect(seen).toEqual([last])
  })

  it('reports a refused start as an error event', async () => {
    const { ai, runs, on, seen } = setup()
    ai.start.mockResolvedValueOnce({ ok: false, error: { code: 'ai-no-key' } })
    await runs.begin('a', job, on)
    expect(seen).toEqual([{ type: 'error', error: { code: 'ai-no-key' } }])
  })

  it('reports a start that throws as check-failed, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { ai, runs, on, seen } = setup()
    ai.start.mockRejectedValueOnce(new Error('bridge gone'))
    await runs.begin('a', job, on)
    expect(seen).toEqual([{ type: 'error', error: { code: 'check-failed' } }])
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('stop cancels the job and lets none of its later events through', async () => {
    const { ai, runs, on, seen, emit } = setup()
    await runs.begin('a', job, on)
    runs.stop('a')
    emit({ jobId: 'j1', type: 'delta', text: 'late' })
    emit({ jobId: 'j1', type: 'done' })
    expect(ai.cancel).toHaveBeenCalledExactlyOnceWith('j1')
    expect(seen).toEqual([])
  })

  it('stop before the job has an id cancels it as soon as it does', async () => {
    const { ai, runs, on, seen } = setup()
    const answer = slowStart(ai)
    const begun = runs.begin('a', job, on)
    runs.stop('a')
    expect(ai.cancel).not.toHaveBeenCalled()
    answer({ ok: true, jobId: 'late' })
    await begun
    expect(ai.cancel).toHaveBeenCalledExactlyOnceWith('late')
    expect(seen).toEqual([])
  })

  it('stop before a start that is then refused says nothing', async () => {
    const { ai, runs, on, seen } = setup()
    const answer = slowStart(ai)
    const begun = runs.begin('a', job, on)
    runs.stop('a')
    answer({ ok: false, error: { code: 'ai-overloaded' } })
    await begun
    expect(seen).toEqual([])
    expect(ai.cancel).not.toHaveBeenCalled()
  })

  it('stopped and begun again before the first id: only the first job is cancelled', async () => {
    const { ai, runs, on, seen, emit } = setup()
    const answer = slowStart(ai)
    const first = runs.begin('a', job, () => expect.unreachable('the first run was stopped'))
    runs.stop('a')
    await runs.begin('a', job, on)
    answer({ ok: true, jobId: 'late' })
    await first
    emit({ jobId: 'j1', type: 'delta', text: 'second' })
    expect(ai.cancel).toHaveBeenCalledExactlyOnceWith('late')
    expect(seen).toEqual([{ type: 'delta', text: 'second' }])
  })

  it('a run begun over a live one takes its place and cancels it', async () => {
    const { ai, runs, on } = setup()
    await runs.begin('a', job, on)
    await runs.begin('a', job, on)
    expect(ai.cancel).toHaveBeenCalledExactlyOnceWith('j1')
  })

  it('stop does nothing for a finished run or an unknown key', async () => {
    const { ai, runs, on, emit } = setup()
    await runs.begin('a', job, on)
    emit({ jobId: 'j1', type: 'done' })
    runs.stop('a')
    runs.stop('never')
    expect(ai.cancel).not.toHaveBeenCalled()
  })

  it('a handler may stop its own run', async () => {
    const { ai, runs, emit } = setup()
    const seen: string[] = []
    await runs.begin('a', job, (event) => {
      seen.push(event.type)
      runs.stop('a')
    })
    emit({ jobId: 'j1', type: 'meta', meta: null })
    emit({ jobId: 'j1', type: 'delta', text: 'x' })
    expect(seen).toEqual(['meta'])
    expect(ai.cancel).toHaveBeenCalledExactlyOnceWith('j1')
  })
})

describe('isRunning', () => {
  it.each(['fetching', 'loading', 'streaming'] as const)('%s is running', (phase) =>
    expect(isRunning(phase)).toBe(true)
  )
  it.each(['idle', 'done', 'stopped', 'error', 'empty', 'short'] as const)('%s is not', (phase) =>
    expect(isRunning(phase)).toBe(false)
  )
})

describe('fixedInAiSettings', () => {
  it('is true only for errors the reader fixes in Settings › AI', () => {
    expect(fixedInAiSettings({ code: 'ai-no-key' })).toBe(true)
    expect(fixedInAiSettings({ code: 'ai-model-unavailable' })).toBe(true)
    expect(fixedInAiSettings({ code: 'ai-overloaded' })).toBe(false)
    expect(fixedInAiSettings(null)).toBe(false)
  })
})

describe('errors from Ollama on this computer', () => {
  it.each(['ollama-not-found', 'ollama-outdated', 'ollama-cloud-model'] as const)(
    '%s is fixed in Settings',
    (code) => {
      expect(fixedInAiSettings({ code })).toBe(true)
      expect(maybeFixedInAiSettings({ code })).toBe(false)
    }
  )
  it.each(['ollama-unreachable', 'ollama-failed', 'ollama-timeout'] as const)(
    '%s is worth another try, then Settings',
    (code) => {
      expect(fixedInAiSettings({ code })).toBe(false)
      expect(maybeFixedInAiSettings({ code })).toBe(true)
    }
  )
  it('offers Settings for no other retry', () => {
    expect(maybeFixedInAiSettings({ code: 'ai-overloaded' })).toBe(false)
    expect(maybeFixedInAiSettings(null)).toBe(false)
  })
})
