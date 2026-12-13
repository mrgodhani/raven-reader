// Every capability the renderer reaches in the main process, declared once
// (spec/SPEC-bridge-capabilities.md). Type-only imports: `types.ts` will import from here.
import type { ProxyPrefs, RefreshPrefs, RefreshStatus } from '../types'
import type { UpdatePrefs, UpdateStatus } from '../update'
import { call, capability, event } from './declare'

/**
 * Application updates, owned by the main process; a stub under dev:web, which has none. No call
 * takes an address: the release page is built in main from the version it found.
 */
export const update = capability('update', {
  status: call<() => Promise<UpdateStatus>>(),
  /** Checks now, or joins the check already running. Works with automatic checks off. */
  check: call<() => Promise<void>>(),
  /** Restarts into a downloaded update; ignored unless one is ready. */
  install: call<() => Promise<void>>(),
  /** Tells the main process the update preferences, at startup and whenever they change. */
  setPrefs: call<(prefs: UpdatePrefs) => Promise<void>>(),
  /** Opens the release page of the version on offer, or of the running version. */
  openReleasePage: call<() => Promise<void>>(),
  /** Every status change. */
  onStatus: event<UpdateStatus>()
})

/** Background refresh of the Local library, owned by the main process. */
export const refresh = capability('refresh', {
  /** Refreshes the Local library now, or joins the run already going. */
  now: call<() => Promise<void>>(),
  status: call<() => Promise<RefreshStatus>>(),
  /** Tells the main process the schedule, at startup and whenever the reader changes it. */
  setPrefs: call<(prefs: RefreshPrefs) => Promise<void>>(),
  /** Every change of a run's progress. */
  onStatus: event<RefreshStatus>()
})

/** The proxy main applies to every request. The password never crosses the bridge. */
export const proxy = capability('proxy', {
  /** Tells the main process the choice, at startup and whenever it or its password changes. */
  setPrefs: call<(prefs: ProxyPrefs) => Promise<void>>()
})

/** Every declared capability; the rest join as they move onto the form. */
export const BRIDGE = { update, refresh, proxy } as const
