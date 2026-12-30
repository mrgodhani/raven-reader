// The life of an AI job as the reader sees it, for every feature that streams one (Catch up,
// Summarise): begun, heard from, and stopped at any moment, even before main has given it an id.
// The stores keep only what their feature's events mean.
import type { AiJob, AiJobEvent, AiResult } from '@shared/ai/types'
import type { CodedError, ErrorCode } from '@shared/errors'

type WithoutId<E> = E extends unknown ? Omit<E, 'jobId'> : never
/** What a run hears. `done` or `error` is the last thing it hears; a stopped run hears nothing. */
export type AiRunEvent = WithoutId<AiJobEvent>

export interface AiRuns {
  /**
   * Begins a run under `key`, in place of any live one. A start that is refused or breaks arrives as
   * an `error` event, like any later failure. Resolves once main has answered.
   */
  begin(key: string, job: AiJob, on: (event: AiRunEvent) => void): Promise<void>
  /** Ends the run under `key`, if one is live, and cancels its job: now, or as soon as it has an id. */
  stop(key: string): void
}

interface Jobs {
  start(job: AiJob): Promise<AiResult<{ jobId: string }>>
  cancel(jobId: string): Promise<void>
  onJob(listener: (event: AiJobEvent) => void): () => void
}

interface Run {
  jobId: string | null
  on: (event: AiRunEvent) => void
}

export function createAiRuns(ai: Jobs): AiRuns {
  /** The live runs. One that isn't here any more is owed nothing but a cancel. */
  const live = new Map<string, Run>()
  let listening = false

  function hear({ jobId, ...event }: AiJobEvent): void {
    for (const [key, run] of live) {
      if (run.jobId !== jobId) continue
      if (event.type === 'done' || event.type === 'error') live.delete(key)
      run.on(event)
      return
    }
  }

  async function begin(key: string, job: AiJob, on: Run['on']): Promise<void> {
    if (!listening) {
      listening = true
      ai.onJob(hear)
    }
    stop(key)
    const run: Run = { jobId: null, on }
    live.set(key, run)
    let result: AiResult<{ jobId: string }>
    try {
      result = await ai.start(job)
    } catch (error) {
      // The bridge itself broke: say so rather than loading forever.
      console.error(error)
      result = { ok: false, error: { code: 'check-failed' } }
    }
    if (live.get(key) !== run) {
      // Stopped while starting. Left alone, the job would run on and spend the reader's tokens.
      if (result.ok) void ai.cancel(result.jobId)
      return
    }
    if (result.ok) {
      run.jobId = result.jobId
      return
    }
    live.delete(key)
    on({ type: 'error', error: result.error })
  }

  function stop(key: string): void {
    const run = live.get(key)
    if (!run) return
    live.delete(key)
    if (run.jobId !== null) void ai.cancel(run.jobId)
  }

  return { begin, stop }
}

const RUNNING: ReadonlySet<string> = new Set(['fetching', 'loading', 'streaming'])

/** Whether a digest or summary phase means work is under way, so Stop makes sense and Build doesn't. */
export const isRunning = (phase: string): boolean => RUNNING.has(phase)

const FIXED_IN_SETTINGS: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'ai-no-key',
  'ai-auth',
  'ai-quota',
  'ai-model-unavailable',
  'ollama-not-found',
  'ollama-outdated',
  'ollama-cloud-model'
])

/** Worth another attempt first, but a change in Settings may be what helps. */
const MAYBE_IN_SETTINGS: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'ollama-unreachable',
  'ollama-failed',
  'ollama-timeout'
])

/** An error the reader fixes in Settings › AI; any other is worth another attempt. */
export const fixedInAiSettings = (error: CodedError | null): boolean =>
  error !== null && FIXED_IN_SETTINGS.has(error.code)

/** An error that offers Settings › AI after Try again. */
export const maybeFixedInAiSettings = (error: CodedError | null): boolean =>
  error !== null && MAYBE_IN_SETTINGS.has(error.code)
