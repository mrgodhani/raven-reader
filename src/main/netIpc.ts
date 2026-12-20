// The one network call the renderer may make. Kept free of Electron imports so it can be tested
// in plain Node; ipc.ts registers it on ipcMain.
import type { FetchResult } from '../shared/types'
import { isPrivateHost } from '../shared/url'

export interface NetDeps {
  fetchText(
    url: string,
    options: { timeoutMs: number; allowPrivate: boolean; expect: 'page' | 'feed' }
  ): Promise<FetchResult>
}

export interface NetHandlers {
  fetchText(url: unknown, options: unknown): Promise<FetchResult>
}

/**
 * Whether the address itself names a private host. The renderer's `allowPrivate` flag is honoured
 * only then, so a public name that resolves into the LAN is never let in by it.
 */
function isLiteralPrivate(url: string): boolean {
  try {
    return isPrivateHost(new URL(url).hostname)
  } catch {
    return false
  }
}

export function createNetHandlers(deps: NetDeps): NetHandlers {
  return {
    async fetchText(url, options) {
      if (typeof url !== 'string') {
        const refused: FetchResult = {
          ok: false,
          status: 0,
          url: '',
          contentType: '',
          body: '',
          error: { code: 'not-web-address' }
        }
        return refused
      }
      const opts = (options ?? {}) as {
        timeoutMs?: unknown
        allowPrivate?: unknown
        expect?: unknown
      }
      const timeoutMs =
        typeof opts.timeoutMs === 'number'
          ? Math.min(20_000, Math.max(1_000, opts.timeoutMs))
          : 15_000
      return deps.fetchText(url, {
        timeoutMs,
        allowPrivate: opts.allowPrivate === true && isLiteralPrivate(url),
        expect: opts.expect === 'page' ? 'page' : 'feed'
      })
    }
  }
}
