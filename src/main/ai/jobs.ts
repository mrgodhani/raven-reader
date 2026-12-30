// The jobs runner: feature modules register a kind (`summary`, `digest`), the renderer starts and
// cancels jobs by name and receives ordered events (`delta`, `meta`, `done`, `error`). At most two
// jobs run at once, one if the model is on this computer, and the rest queue; a job for a target that already has one joins it. No
// Electron imports: `emit` is injected.
import type { AiJob, AiJobEvent, AiResult } from '../../shared/ai/types'
import type { LocalFit } from '../../shared/ai/budget'
import { isLocalProvider } from '../../shared/ai/providers'
import type { CodedError } from '../../shared/errors'
import type { GenerateRequest, StreamStep } from './adapters/types'
import { AiFailure, codedErrorOf } from './failure'
import type { AiService } from './service'
import type { AiTarget } from './target'

export interface AiJobContext {
  /** The provider and model chosen when the job started. Every request of the job goes there. */
  target: AiTarget
  /**
   * Throws an AiFailure when the target can't be used. Call it before reading or announcing
   * anything. Gives what a model on this computer can take, or null for a hosted provider.
   */
  prepare(): Promise<LocalFit | null>
  generate(req: GenerateRequest & { signal: AbortSignal }): AsyncIterable<StreamStep>
  signal: AbortSignal
  /** Call when the model stopped because it ran out of output budget; the job then ends `truncated`. */
  markTruncated(): void
  /**
   * Sends a `meta` event now (never coalesced), after any text already written. Does nothing once
   * the job is cancelled.
   */
  emitMeta(meta: unknown): void
}

export interface AiJobKind<A> {
  /** The arguments rebuilt from known fields, or null when they are not acceptable. */
  validate(args: unknown): A | null
  /** Jobs of the same kind with the same target join one run. */
  target(args: A): string
  /** The text of the answer, in pieces. Throw an AiFailure (or let one escape) to fail the job. */
  run(args: A, ctx: AiJobContext): AsyncIterable<string>
}

export interface AiJobs {
  register<A>(kind: string, handler: AiJobKind<A>): void
  start(job: AiJob): AiResult<{ jobId: string }>
  cancel(jobId: string): void
  cancelAll(): void
}

export const MAX_RUNNING_JOBS = 2
export const DELTA_INTERVAL_MS = 50

/**
 * Turns the steps of `generate` into text for a kind's `run`: it yields each piece of text,
 * throws an AiFailure for an error step, and marks a truncated end on the context.
 */
export async function* textOf(
  steps: AsyncIterable<StreamStep>,
  ctx: Pick<AiJobContext, 'markTruncated'>
): AsyncGenerator<string> {
  for await (const step of steps) {
    if (step.type === 'text') yield step.text
    else if (step.type === 'error') throw new AiFailure(step.error)
    else if (step.type === 'end') {
      if (step.truncated) ctx.markTruncated()
      return
    }
  }
}

interface Entry {
  id: string
  key: string
  kind: AiJobKind<unknown>
  args: unknown
  target: AiTarget
  controller: AbortController
  state: 'queued' | 'running'
}

export function createAiJobs(deps: {
  /** What the reader has chosen now, asked once per job, at its start. */
  target: () => AiTarget | null
  prepare: AiService['prepare']
  generate: AiService['generate']
  emit: (event: AiJobEvent) => void
  now?: () => number
}): AiJobs {
  const now = deps.now ?? Date.now
  const kinds = new Map<string, AiJobKind<unknown>>()
  const entries = new Map<string, Entry>()
  const byKey = new Map<string, Entry>()
  const queue: Entry[] = []
  let running = 0
  let runningLocal = 0
  let counter = 0

  const emit = (event: AiJobEvent): void => {
    try {
      deps.emit(event)
    } catch {
      // a window that has gone away must not stop the job
    }
  }

  function forget(entry: Entry): void {
    entries.delete(entry.id)
    if (byKey.get(entry.key) === entry) byKey.delete(entry.key)
  }

  function pump(): void {
    while (running < MAX_RUNNING_JOBS) {
      // Two at once would load the reader's computer twice over; Ollama would only queue them.
      const at = queue.findIndex((e) => runningLocal === 0 || !isLocalProvider(e.target.provider))
      if (at === -1) return
      const [next] = queue.splice(at, 1)
      running += 1
      if (isLocalProvider(next.target.provider)) runningLocal += 1
      next.state = 'running'
      void execute(next)
    }
  }

  async function execute(entry: Entry): Promise<void> {
    const { signal } = entry.controller
    let pending = ''
    let lastSent = Number.NEGATIVE_INFINITY
    let timer: ReturnType<typeof setTimeout> | undefined
    let truncated = false

    const flush = (): void => {
      clearTimeout(timer)
      timer = undefined
      if (pending === '' || signal.aborted) return
      const text = pending
      pending = ''
      lastSent = now()
      emit({ jobId: entry.id, type: 'delta', text })
    }

    try {
      const ctx: AiJobContext = {
        target: entry.target,
        prepare: () => deps.prepare(entry.target, signal),
        generate: (req) => deps.generate({ ...req, target: entry.target }),
        signal,
        markTruncated: () => {
          truncated = true
        },
        emitMeta: (meta) => {
          if (signal.aborted) return
          flush()
          emit({ jobId: entry.id, type: 'meta', meta })
        }
      }
      for await (const piece of entry.kind.run(entry.args, ctx)) {
        if (signal.aborted) break
        if (piece === '') continue
        pending += piece
        const wait = DELTA_INTERVAL_MS - (now() - lastSent)
        if (wait <= 0) flush()
        else if (timer === undefined) timer = setTimeout(flush, wait)
      }
      if (!signal.aborted) {
        flush()
        emit(
          truncated
            ? { jobId: entry.id, type: 'done', truncated: true }
            : { jobId: entry.id, type: 'done' }
        )
      }
    } catch (error) {
      if (!signal.aborted) {
        flush()
        const coded: CodedError = codedErrorOf(error)
        emit({ jobId: entry.id, type: 'error', error: coded })
      }
    } finally {
      clearTimeout(timer)
      forget(entry)
      running -= 1
      if (isLocalProvider(entry.target.provider)) runningLocal -= 1
      pump()
    }
  }

  return {
    register(kind, handler) {
      kinds.set(kind, handler as AiJobKind<unknown>)
    },

    start(job) {
      const handler = typeof job?.kind === 'string' ? kinds.get(job.kind) : undefined
      if (!handler) return { ok: false, error: { code: 'check-failed' } }
      let args: unknown
      let subject: string
      try {
        args = handler.validate(job.args)
        if (args === null) return { ok: false, error: { code: 'check-failed' } }
        subject = handler.target(args)
      } catch {
        return { ok: false, error: { code: 'check-failed' } }
      }
      const key = `${job.kind}\u0000${subject}`
      // A job for something already being written joins that run: it gets the same id.
      const existing = byKey.get(key)
      if (existing) return { ok: true, jobId: existing.id }

      const target = deps.target()
      if (!target) return { ok: false, error: { code: 'ai-no-key' } }

      counter += 1
      const entry: Entry = {
        id: `job-${counter}-${Math.random().toString(36).slice(2, 10)}`,
        key,
        kind: handler,
        args,
        target,
        controller: new AbortController(),
        state: 'queued'
      }
      entries.set(entry.id, entry)
      byKey.set(key, entry)
      queue.push(entry)
      pump()
      return { ok: true, jobId: entry.id }
    },

    cancel(jobId) {
      const entry = typeof jobId === 'string' ? entries.get(jobId) : undefined
      if (!entry) return
      entry.controller.abort()
      if (entry.state === 'queued') queue.splice(queue.indexOf(entry), 1)
      // Gone at once, so a new start for the same target gets a run of its own rather than
      // joining one that will never report. A running job's `execute` forgets it again, harmlessly.
      forget(entry)
    },

    cancelAll() {
      for (const entry of [...entries.values()]) this.cancel(entry.id)
    }
  }
}
