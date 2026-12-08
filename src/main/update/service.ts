// Decides when Raven checks for a new version and keeps the status every window shows. The
// updater (electron-updater, behind UpdaterPort), the notify-mode version check, the clock and
// the timers are injected, so the rules run in plain Node tests. See spec/SPEC-auto-update.md.
import type { CodedError } from '../../shared/errors'
import {
  CHECK_INTERVAL_MS,
  FIRST_CHECK_DELAY_MS,
  PROGRESS_THROTTLE_MS,
  isDue,
  isNewerVersion,
  updateModeFor,
  type InstallKind,
  type UpdatePhase,
  type UpdatePrefs,
  type UpdateStatus
} from '../../shared/update'
import { NO_UPDATE, updateError } from './errors'

export interface UpdaterEvents {
  onProgress(percent: number): void
  onDownloaded(version: string): void
  onError(error: unknown): void
}

/** What the service needs from electron-updater in auto mode. */
export interface UpdaterPort {
  /** Checks for a newer version; when there is one, its download starts. */
  check(): Promise<{ version: string } | null>
  quitAndInstall(): void
  on(events: UpdaterEvents): void
}

export type LatestVersionResult = { ok: true; version: string } | { ok: false; error: CodedError }

export interface UpdateServiceDeps {
  kind: InstallKind
  /** The running version. */
  current: string
  /** electron-updater, used only in auto mode. */
  port?: UpdaterPort
  /** The newest published version, for notify mode. */
  latestVersion: () => Promise<LatestVersionResult>
  prefs: UpdatePrefs
  lastCheckedAt: string | null
  saveLastCheckedAt: (iso: string) => void
  /** Whether the proxy settings are unusable, so a failed connection is the settings' fault. */
  proxyBlocked: () => boolean
  now: () => Date
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  broadcast: (status: UpdateStatus) => void
  log: (message: string, error?: unknown) => void
}

export interface UpdateService {
  /** Schedules the first automatic check. */
  start(): void
  /** Checks now, or joins the check already running. Allowed with automatic checks off. */
  check(): Promise<void>
  /** Restarts into a downloaded update. Ignored unless one is ready. */
  install(): void
  setPrefs(prefs: UpdatePrefs): void
  /** After the computer wakes: checks if the last check is six hours old. */
  resume(): void
  status(): UpdateStatus
  stop(): void
}

export function createUpdateService(deps: UpdateServiceDeps): UpdateService {
  const mode = updateModeFor(deps.kind)
  let prefs = deps.prefs
  let lastCheckedAt = deps.lastCheckedAt
  let phase: UpdatePhase =
    mode === 'none' ? { phase: 'disabled', reason: 'dev' } : { phase: 'idle', lastCheckedAt }
  let running: Promise<void> | null = null
  let timer: unknown = null
  let stopped = false
  let lastProgressAt = -Infinity
  // Set once Restart has been pressed, so a second press can't re-enter electron-updater.
  let installing = false

  const status = (): UpdateStatus => ({ ...phase, current: deps.current, mode, kind: deps.kind })
  const set = (next: UpdatePhase): void => {
    phase = next
    deps.broadcast(status())
  }
  // Once an update is downloading or on disk there is nothing more to check for.
  const settled = (): boolean => phase.phase === 'downloading' || phase.phase === 'ready'

  function clear(): void {
    if (timer !== null) deps.clearTimer(timer)
    timer = null
  }

  function schedule(ms: number): void {
    clear()
    if (stopped || mode === 'none' || !prefs.autoCheck || settled()) return
    timer = deps.setTimer(() => {
      timer = null
      void check()
    }, ms)
  }

  function remaining(): number {
    const last = lastCheckedAt ? Date.parse(lastCheckedAt) : NaN
    if (Number.isNaN(last)) return 0
    return Math.max(0, last + CHECK_INTERVAL_MS - deps.now().getTime())
  }

  function checked(): string {
    lastCheckedAt = deps.now().toISOString()
    deps.saveLastCheckedAt(lastCheckedAt)
    return lastCheckedAt
  }

  function failed(error: unknown): CodedError | typeof NO_UPDATE {
    deps.log('Update check failed', error)
    return updateError(error, { proxyBlocked: deps.proxyBlocked() })
  }

  async function checkAuto(): Promise<void> {
    if (!deps.port) return
    set({ phase: 'checking', lastCheckedAt })
    try {
      const found = await deps.port.check()
      const at = checked()
      if (found) {
        lastProgressAt = -Infinity
        set({ phase: 'downloading', version: found.version, percent: 0 })
      } else {
        set({ phase: 'idle', lastCheckedAt: at })
      }
    } catch (error) {
      const result = failed(error)
      const at = checked()
      set(
        result === NO_UPDATE
          ? { phase: 'idle', lastCheckedAt: at }
          : { phase: 'error', error: result, lastCheckedAt: at }
      )
    }
  }

  async function checkNotify(): Promise<void> {
    // A version already on offer stays on offer while Raven looks again, so the sidebar line
    // never flickers; a failed re-check leaves it as it is.
    const offered = phase.phase === 'available' ? phase : null
    if (!offered) set({ phase: 'checking', lastCheckedAt })
    const result = await deps.latestVersion().catch((error: unknown): LatestVersionResult => {
      const coded = failed(error)
      return { ok: false, error: coded === NO_UPDATE ? { code: 'update-failed' } : coded }
    })
    const at = checked()
    if (!result.ok) {
      deps.log(`Update check failed: ${result.error.code}`)
      if (!offered) set({ phase: 'error', error: result.error, lastCheckedAt: at })
      return
    }
    set(
      isNewerVersion(result.version, deps.current)
        ? { phase: 'available', version: result.version }
        : { phase: 'idle', lastCheckedAt: at }
    )
  }

  function check(): Promise<void> {
    if (mode === 'none' || stopped || settled()) return Promise.resolve()
    if (running) return running
    clear()
    running = (mode === 'auto' ? checkAuto() : checkNotify()).finally(() => {
      running = null
      schedule(CHECK_INTERVAL_MS)
    })
    return running
  }

  // A failed download, or a restart that can't install what was downloaded. A failed check also
  // rejects check(), so it never arrives here.
  function updateFailed(error: unknown): void {
    if (phase.phase !== 'downloading' && phase.phase !== 'ready') return
    installing = false
    const result = failed(error)
    set({
      phase: 'error',
      error: result === NO_UPDATE ? { code: 'update-failed' } : result,
      lastCheckedAt
    })
    schedule(CHECK_INTERVAL_MS)
  }

  deps.port?.on({
    onProgress(percent) {
      if (phase.phase !== 'downloading') return
      phase = { ...phase, percent: Math.max(0, Math.min(100, Math.round(percent))) }
      const now = deps.now().getTime()
      if (now - lastProgressAt < PROGRESS_THROTTLE_MS) return
      lastProgressAt = now
      deps.broadcast(status())
    },
    onDownloaded(version) {
      if (phase.phase !== 'downloading') return
      clear()
      set({ phase: 'ready', version })
    },
    onError: updateFailed
  })

  return {
    start() {
      schedule(FIRST_CHECK_DELAY_MS)
    },
    check,
    install() {
      if (phase.phase !== 'ready' || installing) return
      installing = true
      try {
        deps.port?.quitAndInstall()
      } catch (error) {
        // The installer can fail before the app quits; say so instead of leaving a dead button.
        updateFailed(error)
      }
    },
    setPrefs(next) {
      prefs = next
      if (!prefs.autoCheck) return clear()
      if (running || settled() || timer !== null) return
      if (isDue(deps.now(), lastCheckedAt, prefs)) void check()
      else schedule(remaining())
    },
    resume() {
      if (!running && isDue(deps.now(), lastCheckedAt, prefs)) void check()
    },
    status,
    stop() {
      stopped = true
      clear()
    }
  }
}
