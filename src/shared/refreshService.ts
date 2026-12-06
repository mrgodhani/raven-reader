// Owns the refresh schedule: when to run, that runs never overlap, and what the windows are told.
// The clock, timers, saving and the run itself are injected, so it is tested with fake timers.
import { effectivePrefs, isDueAtLaunch, nextRunAt } from './refresh'
import type { RefreshPrefs, RefreshStatus } from './types'
import { refreshTicking } from './refreshPolicy'
import { createRunner, type RunDeps } from './refreshRun'

export interface RefreshServiceDeps {
  now(): Date
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
  initialPrefs: RefreshPrefs
  runnerDeps: Omit<RunDeps, 'onProgress'>
  loadLastRunAt(): Promise<string | null>
  saveLastRunAt(iso: string): Promise<void>
  broadcast(status: RefreshStatus): void
  /** Called once per distinct unusable cron expression, which then runs as the default interval. */
  onInvalidCron?(cron: string): void
  /**
   * Runs after the Local run, inside the same run (sync of every signed-in account), before the
   * last-run time is saved. The run, and so no-overlap, lasts until it settles. A throw is logged
   * and doesn't stop the last-run time being saved.
   */
  afterRun?: () => Promise<void>
}

export interface RefreshService {
  /** Loads the last run and starts the schedule, running now if one is due. */
  start(): Promise<void>
  setPrefs(prefs: RefreshPrefs): void
  setWindowOpen(open: boolean): void
  /** Runs now, or joins the run already going. Works in every mode. */
  refreshNow(): Promise<void>
  /** The computer woke up: run if one is overdue, and set the timer again. */
  resume(): void
  status(): RefreshStatus
  stop(): void
}

// Timers can't wait longer than about 24 days; a longer wait is taken in steps.
const MAX_WAIT_MS = 2_000_000_000
// A timer can fire a hair before its time, which would look "not due yet".
const TOLERANCE_MS = 1_000
const PADDING_MS = 20

export function createRefreshService(deps: RefreshServiceDeps): RefreshService {
  let prefs = deps.initialPrefs
  let windowOpen = false
  let started = false
  let lastRunAt: Date | null = null
  let timer: unknown = null
  let dueAt: Date | null = null
  let status: RefreshStatus = { phase: 'idle', done: 0, total: 0, failed: 0, lastRunAt: null }
  /** The whole run (Local, then `afterRun`, then saving), while one is going. */
  let current: Promise<void> | null = null
  const warnedCrons = new Set<string>()

  const publish = (next: Partial<RefreshStatus>): void => {
    status = { ...status, ...next }
    deps.broadcast(status)
  }

  const runner = createRunner({
    ...deps.runnerDeps,
    onProgress: (p) => publish({ phase: 'running', ...p })
  })

  const ticking = (): boolean => refreshTicking({ prefs, windowOpen })
  const busy = (): boolean => current !== null

  function clear(): void {
    if (timer !== null) deps.clearTimer(timer)
    timer = null
    dueAt = null
  }

  function reschedule(): void {
    clear()
    if (!started || !ticking() || busy()) return
    const now = deps.now()
    const due = nextRunAt(prefs, now, lastRunAt)
    if (!due) return
    dueAt = due
    const ahead = due.getTime() - now.getTime()
    const wait = ahead <= 0 ? 0 : Math.min(ahead + PADDING_MS, MAX_WAIT_MS)
    timer = deps.setTimer(onTimer, wait)
  }

  function onTimer(): void {
    timer = null
    const due = dueAt
    dueAt = null
    if (!ticking()) return
    const now = deps.now()
    // A long wait was taken in steps: not due yet, so wait again.
    if (due && due.getTime() - now.getTime() > TOLERANCE_MS) return reschedule()
    // A run still going means this one is skipped, not queued.
    if (busy()) return
    void runNow()
  }

  async function runNow(): Promise<void> {
    if (current) return current
    current = runOnce().finally(() => {
      current = null
      reschedule()
    })
    return current
  }

  async function runOnce(): Promise<void> {
    clear()
    publish({ phase: 'running', done: 0, total: 0, failed: 0 })
    try {
      await runner.run()
    } catch (error) {
      console.warn('Refresh run failed', error)
    }
    const ended = deps.now()
    // Counts stay as the last progress reported them, so the footer can say how it went.
    lastRunAt = ended
    publish({ phase: 'idle', lastRunAt: ended.toISOString() })
    if (deps.afterRun) {
      try {
        await deps.afterRun()
      } catch (error) {
        console.warn('The step after refresh failed', error)
      }
    }
    try {
      await deps.saveLastRunAt(ended.toISOString())
    } catch (error) {
      console.warn('Couldn’t save when refresh last ran', error)
    }
  }

  function dueNow(): boolean {
    return ticking() && !busy() && isDueAtLaunch(prefs, deps.now(), lastRunAt)
  }

  function checkCron(): void {
    const { fellBack } = effectivePrefs(prefs)
    if (fellBack && !warnedCrons.has(prefs.cron)) {
      warnedCrons.add(prefs.cron)
      deps.onInvalidCron?.(prefs.cron)
    }
  }

  return {
    async start() {
      const saved = await deps.loadLastRunAt().catch((error: unknown) => {
        console.warn('Couldn’t read when refresh last ran', error)
        return null
      })
      const parsed = saved ? new Date(saved) : null
      lastRunAt = parsed && !Number.isNaN(parsed.getTime()) ? parsed : null
      status = { ...status, lastRunAt: lastRunAt ? lastRunAt.toISOString() : null }
      started = true
      checkCron()
      if (dueNow()) void runNow()
      else reschedule()
    },

    setPrefs(next) {
      prefs = next
      checkCron()
      reschedule()
    },

    setWindowOpen(open) {
      const opened = open && !windowOpen
      windowOpen = open
      if (started && opened && dueNow()) void runNow()
      else reschedule()
    },

    refreshNow: () => runNow(),

    resume() {
      if (!started) return
      if (dueNow()) void runNow()
      else reschedule()
    },

    status: () => status,

    stop() {
      started = false
      clear()
    }
  }
}
