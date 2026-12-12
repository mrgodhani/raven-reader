// The settings main needs as well as the renderer, declared once for both processes: each slice has
// one default, one repair and one parse rule. Pure, so it holds no Node or Electron imports.
import { repairAiPrefs } from './ai/prefs'
import { defaultAiPrefs, type AiPrefs } from './ai/types'
import { repairProxyPrefs } from './proxy'
import { DEFAULT_REFRESH_PREFS, repairRefreshPrefs } from './refresh'
import type { ProxyPrefs, RefreshPrefs } from './types'
import { DEFAULT_UPDATE_PREFS, repairUpdatePrefs, type UpdatePrefs } from './update'

/** The keys in `Settings` and in settings.json that main keeps a copy of. */
export type MirroredKey = 'refresh' | 'proxy' | 'updates' | 'ai'

/** The value each mirrored key holds. */
export interface MirroredValues {
  refresh: RefreshPrefs
  proxy: ProxyPrefs
  updates: UpdatePrefs
  ai: AiPrefs
}

/** A setting main needs as well as the renderer: one default and one repair for both processes. */
export interface MirroredSlice<T, K extends string = MirroredKey> {
  /** The key in `Settings` and in settings.json. */
  key: K
  /** A fresh object on every call, so no caller can change the default for the next one. */
  defaults(): T
  /** Field by field: whatever isn't usable falls back to the default. */
  repair(value: unknown): T
  /** Main's rule for what the renderer sends: refuse the call, or repair it. */
  parse(value: unknown): T
}

function slice<K extends MirroredKey>(
  key: K,
  message: string,
  defaults: () => MirroredValues[K],
  repair: (value: unknown) => MirroredValues[K]
): MirroredSlice<MirroredValues[K], K> {
  return {
    key,
    defaults,
    repair,
    parse(value) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(message)
      }
      return repair(value)
    }
  }
}

export const refreshSlice = slice(
  'refresh',
  'Invalid refresh settings',
  () => ({ ...DEFAULT_REFRESH_PREFS }),
  repairRefreshPrefs
)

export const proxySlice = slice(
  'proxy',
  'Invalid proxy settings',
  () => repairProxyPrefs(undefined),
  repairProxyPrefs
)

export const updatesSlice = slice(
  'updates',
  'Invalid update settings',
  () => ({ ...DEFAULT_UPDATE_PREFS }),
  repairUpdatePrefs
)

export const aiSlice = slice('ai', 'Invalid AI settings', defaultAiPrefs, repairAiPrefs)

/** Every mirrored slice by key, each typed to its own value. */
export const MIRRORED_SLICES: { [K in MirroredKey]: MirroredSlice<MirroredValues[K], K> } = {
  refresh: refreshSlice,
  proxy: proxySlice,
  updates: updatesSlice,
  ai: aiSlice
}
