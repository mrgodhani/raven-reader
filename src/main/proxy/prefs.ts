// The proxy choice as the main process sees it: read from settings.json at startup (before any
// window exists, so a scheduled refresh uses it) and replaced whenever the renderer reports a
// change. The password is never here; it stays in the secret store.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { repairProxyPrefs } from '../../shared/proxy'
import type { ProxyPrefs } from '../../shared/types'

/** What the renderer sent over the bridge: it must be an object, or the call is refused. */
export function parseProxyPrefs(value: unknown): ProxyPrefs {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Invalid proxy settings')
  }
  return repairProxyPrefs(value)
}

/** The saved choice, read synchronously at startup. A missing or damaged file means No proxy. */
export function readSavedProxyPrefs(userDataDir: string): ProxyPrefs {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(userDataDir, 'raven', 'settings.json'), 'utf8')
    )
    return repairProxyPrefs((parsed as { proxy?: unknown } | null)?.proxy)
  } catch {
    return repairProxyPrefs(undefined)
  }
}
