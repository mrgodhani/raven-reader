// The one network call the renderer may make. Kept free of Electron imports so it can be tested
// in plain Node; ipc.ts registers it on ipcMain.
import type { FetchResult } from '../shared/types'

export interface NetDeps {
  fetchText(
    url: string,
    options: { timeoutMs: number; allowPrivate: boolean; expect: 'page' | 'feed' }
  ): Promise<FetchResult>
}

export interface NetHandlers {
  fetchText(url: unknown, options: unknown): Promise<FetchResult>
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
        allowPrivate: opts.allowPrivate === true,
        expect: opts.expect === 'page' ? 'page' : 'feed'
      })
    }
  }
}
