// Notify mode (.deb and snap): the newest published version, read from the latest release's
// latest-linux.yml. Only its `version` line is read; nothing is downloaded or installed. The
// request goes through fetchText, so it follows redirects hop by hop, uses the proxy, and is
// capped in size and time.
import type { FetchOptions } from '../fetch'
import type { FetchResult } from '../../shared/types'
import { LATEST_LINUX_INFO_URL, isVersion } from '../../shared/update'
import type { LatestVersionResult } from './service'

type Fetch = (url: string, options?: FetchOptions) => Promise<FetchResult>

const TOP_LEVEL_VERSION = /^version:[ \t]*(['"]?)([^'"\s]+)\1[ \t]*$/m

export function createLatestVersion(fetch: Fetch): () => Promise<LatestVersionResult> {
  return async () => {
    const res = await fetch(LATEST_LINUX_INFO_URL, { timeoutMs: 15_000, maxBytes: 64 * 1024 })
    if (res.error) return { ok: false, error: res.error }
    if (!res.ok) return { ok: false, error: { code: 'http', status: res.status } }
    const version = res.truncated ? null : TOP_LEVEL_VERSION.exec(res.body)?.[2]
    return isVersion(version)
      ? { ok: true, version }
      : { ok: false, error: { code: 'update-failed' } }
  }
}
