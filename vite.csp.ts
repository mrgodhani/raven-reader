// The reader page ships with `connect-src 'self'`: the renderer reaches the network only through
// the main process. Vite's dev server needs a websocket for hot reload, so under `serve` (electron-vite
// dev and dev:web) this plugin adds the dev addresses to the page's policy; a build never sees them.
import type { Plugin } from 'vite'

export const DEV_CONNECT_SOURCES = ['ws:', 'http://localhost:*'] as const

/** The page with the dev server's addresses added to a `connect-src 'self'` directive. */
export function withDevConnectSources(html: string): string {
  return html.replace(
    /(connect-src 'self')(?=;|")/,
    (found) => `${found} ${DEV_CONNECT_SOURCES.join(' ')}`
  )
}

export function devCsp(): Plugin {
  return {
    name: 'raven-dev-csp',
    apply: 'serve',
    transformIndexHtml: (html) => withDevConnectSources(html)
  }
}
