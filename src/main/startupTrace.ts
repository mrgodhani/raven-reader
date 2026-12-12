export interface StartupTrace {
  /** Notes that a startup stage has finished; prints the time it took when tracing is on. */
  mark(name: string): void
  readonly marks: readonly { name: string; sinceStartMs: number }[]
}

export interface StartupTraceOptions {
  enabled: boolean
  now: () => number
  log: (line: string) => void
}

/**
 * Opt-in timing of the stages between launch and the first window (`RAVEN_STARTUP_TRACE=1`), so
 * a slow start can be pinned on a stage instead of guessed at. Off, it records and prints nothing.
 */
export function createStartupTrace({ enabled, now, log }: StartupTraceOptions): StartupTrace {
  const start = now()
  let last = start
  const marks: { name: string; sinceStartMs: number }[] = []
  return {
    marks,
    mark(name) {
      if (!enabled) return
      const at = now()
      const sinceStartMs = Math.round(at - start)
      log(`[startup] ${name} +${Math.round(at - last)} ms (${sinceStartMs} ms)`)
      marks.push({ name, sinceStartMs })
      last = at
    }
  }
}
