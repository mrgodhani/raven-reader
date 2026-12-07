// Development-only: opens the update UI (Settings › About and the sidebar line) in any state from
// `?update=` (see preview.ts for the grammar), on a fake in-memory update bridge. Nothing is
// checked, downloaded, installed or opened.
import { isErrorCode } from '@shared/errors'
import type { RavenApi } from '@shared/types'
import type { InstallKind, UpdatePhase, UpdateStatus } from '@shared/update'

const CURRENT = '2.0.0'
const NEXT = '2.1.0'
const CHECK_MS = 1500

const STATES = [
  'uptodate',
  'never',
  'checking',
  'downloading',
  'ready',
  'available',
  'error',
  'disabled'
] as const
type UpdatePreview = (typeof STATES)[number]

function isState(value: string | null): value is UpdatePreview {
  return (STATES as readonly (string | null)[]).includes(value)
}

/** The status a `?update=` value asks for, with `&updatekind` and `&updateerror`, or null. */
export function parseUpdatePreview(search: string): UpdateStatus | null {
  const params = new URLSearchParams(search)
  const state = params.get('update')
  if (!isState(state)) return null
  if (state === 'disabled') {
    return { phase: 'disabled', reason: 'dev', current: CURRENT, mode: 'none', kind: 'unpackaged' }
  }
  const asked = params.get('updatekind')
  const kind: InstallKind =
    asked === 'deb' || asked === 'snap' ? asked : state === 'available' ? 'deb' : 'mac'
  const code = params.get('updateerror')
  const phase: Record<Exclude<UpdatePreview, 'disabled'>, UpdatePhase> = {
    uptodate: {
      phase: 'idle',
      lastCheckedAt: new Date(Date.now() - 12 * 60_000).toISOString()
    },
    never: { phase: 'idle', lastCheckedAt: null },
    checking: { phase: 'checking', lastCheckedAt: null },
    downloading: { phase: 'downloading', version: NEXT, percent: 42 },
    ready: { phase: 'ready', version: NEXT },
    available: { phase: 'available', version: NEXT },
    error: {
      phase: 'error',
      // `http` needs a status to read well, so it falls back like an unknown code.
      error: { code: isErrorCode(code) && code !== 'http' ? code : 'network' },
      lastCheckedAt: null
    }
  }
  return {
    ...phase[state],
    current: CURRENT,
    mode: kind === 'mac' ? 'auto' : 'notify',
    kind
  } as UpdateStatus
}

/**
 * An update bridge that answers one status from memory. Check now walks through `checking` to up
 * to date, so the spinner can be reviewed; everything else does nothing.
 */
export function previewUpdateBridge(start: UpdateStatus): RavenApi['update'] {
  let status = start
  const listeners = new Set<(s: UpdateStatus) => void>()
  const set = (next: UpdateStatus): void => {
    status = next
    for (const listener of listeners) listener({ ...status })
  }
  const base = { current: start.current, mode: start.mode, kind: start.kind }
  return {
    status: async () => ({ ...status }),
    check: async () => {
      set({ ...base, phase: 'checking', lastCheckedAt: null } as UpdateStatus)
      setTimeout(
        () =>
          set({ ...base, phase: 'idle', lastCheckedAt: new Date().toISOString() } as UpdateStatus),
        CHECK_MS
      )
    },
    install: async () => undefined,
    setPrefs: async () => undefined,
    openReleasePage: async () => undefined,
    onStatus: (callback) => {
      listeners.add(callback)
      return () => listeners.delete(callback)
    }
  }
}

/**
 * Makes `window.api.update` the fake for a `?update=` page, which is where `updateBridge()`
 * looks; call it before the update store starts. Returns whether it did.
 */
export function applyUpdatePreview(search: string): boolean {
  const status = parseUpdatePreview(search)
  if (!status) return false
  const bridge = previewUpdateBridge(status)
  const w = window as unknown as { api?: Partial<RavenApi> }
  try {
    if (w.api) w.api.update = bridge
    else w.api = { update: bridge }
  } catch {
    // A frozen bridge (the real preload) can't be replaced; the preview then shows the real one.
    return false
  }
  return true
}
