// Where the reader's window may go (Electron security checklist, item 13). The window shows the
// app's own page and nothing else: a link the page follows leaves for the system browser or mail
// app, a server redirect can't take the page elsewhere, and an embedded video player may move only
// within its own origin. No Electron imports, so it is tested in plain Node; index.ts wires it to
// `will-navigate`, `will-redirect` and `will-frame-navigate`.
import { isSafeExternalUrl } from '../shared/url'
import { originOf } from './appUrl'

export type TopNavigation = 'stay' | 'open-externally' | 'refuse'

/** What to do when the top frame wants to go to `url`, for a page served from `appOrigin`. */
export function topNavigation(url: string, appOrigin: string): TopNavigation {
  if (originOf(url) === appOrigin) return 'stay'
  if (isSafeExternalUrl(url) || /^mailto:/i.test(url)) return 'open-externally'
  return 'refuse'
}

/** Whether a frame inside the page (an embedded player) may navigate to `url`. */
export function frameNavigationAllowed(url: string, embedOrigins: readonly string[]): boolean {
  const origin = originOf(url)
  return origin !== null && embedOrigins.includes(origin)
}

/** Whether a server redirect may take the top frame to `url`. */
export function redirectAllowed(url: string, appOrigin: string): boolean {
  return originOf(url) === appOrigin
}
