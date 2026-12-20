// What a page may be granted when it asks for a browser permission. Electron grants every request
// unless a handler is set, so index.ts sets both on the session: the request handler passes
// `details.requestingUrl` and the check handler passes `requestingOrigin`, each to `allowPermission`
// (the hidden refresh worker's session uses `denyAll`). Anything not listed here is refused,
// including `openExternal`: links open through the `shell` capability, never through the page.
// No Electron imports, so it is tested in plain Node.

import { originOf } from './appUrl'

export interface PermissionPolicy {
  /** The origin of the app's own pages: APP_ORIGIN, or the dev server's origin. */
  appOrigin: string
  /** Origins of the video players the reader embeds. */
  embedOrigins: readonly string[]
}

/** The video players the reader embeds (`lib/embed.ts`, the CSP's frame-src). */
export const EMBED_ORIGINS: readonly string[] = [
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com'
]

// Copy link, copy code and copy summary write text; videos and the player go fullscreen.
const APP_PERMISSIONS: ReadonlySet<string> = new Set(['clipboard-sanitized-write', 'fullscreen'])
const EMBED_PERMISSIONS: ReadonlySet<string> = new Set(['fullscreen'])

/** Whether `permission` may be granted to a page or frame at `requesting` (a URL or an origin). */
export function allowPermission(
  policy: PermissionPolicy,
  permission: string,
  requesting: string | null | undefined
): boolean {
  if (!requesting) return false
  const origin = originOf(requesting)
  if (origin === null) return false
  if (origin === originOf(policy.appOrigin)) return APP_PERMISSIONS.has(permission)
  if (policy.embedOrigins.some((embed) => originOf(embed) === origin)) {
    return EMBED_PERMISSIONS.has(permission)
  }
  return false
}

/** The policy for a session that must never be granted anything (the hidden refresh worker). */
export function denyAll(): boolean {
  return false
}
