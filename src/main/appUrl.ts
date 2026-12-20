// Where the app's own pages are served from in a packaged build: `app://raven/…`, a custom
// standard scheme (registered in index.ts, answered by appProtocol.ts) instead of `file://`, so the
// renderer has an origin of its own and a page can't reach the rest of the disk through it.
// No Electron imports, so it is tested in plain Node.

export const APP_SCHEME = 'app'
export const APP_HOST = 'raven'
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`

/** The address of a bundled page, e.g. `app://raven/index.html`. */
export function appPageUrl(page: 'index.html' | 'refresh-worker.html'): string {
  return `${APP_ORIGIN}/${page}`
}

/**
 * The origin of an app or web address, as `scheme://host[:port]`, lower case; null for anything
 * else. `URL.origin` is "null" for a scheme it doesn't know, which `app:` is to Node.
 */
export function originOf(input: string): string | null {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  const scheme = url.protocol.toLowerCase()
  if (scheme !== 'http:' && scheme !== 'https:' && scheme !== `${APP_SCHEME}:`) return null
  if (!url.host) return null
  return `${scheme}//${url.host.toLowerCase()}`
}
