// The server address a reader types, made into the one Raven saves and talks to (SPEC delta
// sync-miniflux-greader, behaviour 1): a scheme when none was typed, no trailing slash, and none
// of the endpoint paths people paste by mistake (the descriptor's `strip` list, such as an API
// prefix or the web UI's path), since the protocol's own base path is added from the descriptor.
// A path prefix (a server installed under a sub-path) is kept. Pure; validation is elsewhere.
import type { SyncService } from '../types'
import { SERVICES } from './services'

export function normaliseServerUrl(service: SyncService, raw: string): string {
  let url = raw.trim()
  if (url === '') return ''
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`
  url = url.replace(/\/+$/, '')
  const { server } = SERVICES[service]
  if (server.kind !== 'user') return url
  const suffixes = [server.basePath, ...(server.strip ?? [])]
    .filter((s): s is string => Boolean(s))
    .sort((a, b) => b.length - a.length)
  const lower = url.toLowerCase()
  // Where the path starts: the host itself is never stripped.
  const pathStart = url.indexOf('/', url.indexOf('//') + 2)
  if (pathStart === -1) return url
  for (const suffix of suffixes) {
    // Every suffix starts with '/', so a match is always whole path segments.
    const s = suffix.toLowerCase().replace(/\/+$/, '')
    const rest = url.length - s.length
    if (rest >= pathStart && lower.endsWith(s)) return url.slice(0, rest).replace(/\/+$/, '')
  }
  return url
}
