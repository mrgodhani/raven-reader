// Application auto-update: the contracts shared by the main process, the bridge and the
// renderer, and the pure rules behind them (spec/SPEC-auto-update.md). No Electron imports.
import type { CodedError } from './errors'

/** How this copy of Raven Reader was installed. `store` is a Microsoft Store (MSIX) install. */
export type InstallKind = 'mac' | 'appimage' | 'deb' | 'snap' | 'store' | 'unpackaged'

/**
 * `auto`: electron-updater downloads and installs. `notify`: Raven only says a new version
 * exists and links to it. `none`: no checks at all (a development build).
 */
export type UpdateMode = 'auto' | 'notify' | 'none'

export interface UpdatePrefs {
  /** Check at launch and every six hours. A check by hand works either way. */
  autoCheck: boolean
}

export type UpdatePhase =
  | { phase: 'disabled'; reason: 'dev' | 'web' }
  /** Up to date, or not checked yet when `lastCheckedAt` is null. */
  | { phase: 'idle'; lastCheckedAt: string | null }
  | { phase: 'checking'; lastCheckedAt: string | null }
  | { phase: 'downloading'; version: string; percent: number }
  /** Downloaded; it installs on restart or the next quit. */
  | { phase: 'ready'; version: string }
  /** Notify mode: a newer version exists, to download from its release page. */
  | { phase: 'available'; version: string }
  | { phase: 'error'; error: CodedError; lastCheckedAt: string | null }

export type UpdateStatus = UpdatePhase & {
  /** The running version. */
  current: string
  mode: UpdateMode
  kind: InstallKind
}

export const DEFAULT_UPDATE_PREFS: UpdatePrefs = { autoCheck: true }
/** The first automatic check waits this long after launch, so it doesn't compete with the launch refresh. */
export const FIRST_CHECK_DELAY_MS = 10_000
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
/** Download progress reaches the renderer at most this often. */
export const PROGRESS_THROTTLE_MS = 250

const RELEASES = 'https://github.com/mrgodhani/raven-reader/releases'
/** The x64 Linux metadata of the newest stable release; notify mode reads only its version. */
export const LATEST_LINUX_INFO_URL = `${RELEASES}/latest/download/latest-linux.yml`

export function updateModeFor(kind: InstallKind): UpdateMode {
  switch (kind) {
    case 'mac':
    case 'appimage':
      return 'auto'
    case 'deb':
    case 'snap':
      return 'notify'
    case 'store':
    case 'unpackaged':
      return 'none'
  }
}

/** Whether an automatic check is due. A clock that moved backwards counts as due. */
export function isDue(now: Date, lastCheckedAt: string | null, prefs: UpdatePrefs): boolean {
  if (!prefs.autoCheck) return false
  if (!lastCheckedAt) return true
  const last = Date.parse(lastCheckedAt)
  if (Number.isNaN(last)) return true
  const elapsed = now.getTime() - last
  return elapsed < 0 || elapsed >= CHECK_INTERVAL_MS
}

/** Whatever isn't usable falls back to the default; unknown fields are dropped. */
export function repairUpdatePrefs(value: unknown): UpdatePrefs {
  const o = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  return {
    autoCheck: typeof o.autoCheck === 'boolean' ? o.autoCheck : DEFAULT_UPDATE_PREFS.autoCheck
  }
}

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export function isVersion(value: unknown): value is string {
  return typeof value === 'string' && SEMVER.test(value)
}

interface Parsed {
  core: [number, number, number]
  pre: string[]
}

function parse(version: string): Parsed | null {
  const m = SEMVER.exec(version)
  if (!m) return null
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] }
}

function comparePre(a: string[], b: string[]): number {
  // A release outranks its own pre-releases.
  if (a.length === 0 || b.length === 0) return b.length - a.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined) return -1
    if (b[i] === undefined) return 1
    const an = /^\d+$/.test(a[i]) ? Number(a[i]) : null
    const bn = /^\d+$/.test(b[i]) ? Number(b[i]) : null
    if (an !== null && bn !== null) {
      if (an !== bn) return an - bn
    } else if (an !== null) return -1
    else if (bn !== null) return 1
    else if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

/**
 * Whether `candidate` should be offered to an install at `current`. A stable install is never
 * offered a pre-release; build metadata is ignored, as semver says.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const c = parse(candidate)
  const r = parse(current)
  if (!c || !r) return false
  if (r.pre.length === 0 && c.pre.length > 0) return false
  for (let i = 0; i < 3; i++) {
    if (c.core[i] !== r.core[i]) return c.core[i] > r.core[i]
  }
  return comparePre(c.pre, r.pre) > 0
}

/** The release page for a version. Built only from a validated version, so no other page opens. */
export function releasePageUrl(version: string): string {
  if (!isVersion(version)) throw new Error('Not a version')
  return `${RELEASES}/tag/v${version}`
}
