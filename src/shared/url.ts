/** Only web links may leave the app for the system browser. */
export function isSafeExternalUrl(input: string): boolean {
  try {
    const url = new URL(input)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Turns what a person types into a feed address into a canonical http(s) URL,
 * or null when it can't be one.
 */
export function normalizeFeedUrl(input: string): string | null {
  let trimmed = input.trim()
  if (!trimmed) return null
  // "feed://host/path" is https; "feed:https://host/path" is the address after the prefix.
  if (/^feed:\/\//i.test(trimmed)) trimmed = `https://${trimmed.slice(7)}`
  else if (/^feed:/i.test(trimmed)) trimmed = trimmed.slice(5)
  // "host:8080/path" has a colon but no scheme. Any other "word:" prefix is a scheme
  // (mailto:, javascript:, ftp://), and only http(s) is a web address.
  const scheme = /^([a-z][a-z0-9+.-]*):(?!\d+(?:[/?#]|$))/i.exec(trimmed)?.[1].toLowerCase()
  if (scheme && scheme !== 'http' && scheme !== 'https') return null
  const candidate = scheme ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname
  if (!host || (!host.includes('.') && host !== 'localhost')) return null
  return url.toString()
}

/**
 * A key under which every spelling of one feed address is equal: scheme, a leading "www.",
 * a trailing slash, a default port and a fragment don't make a different feed.
 * Empty when the input isn't a web address.
 */
export function canonicalFeedKey(input: string): string {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return ''
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
  const host = url.hostname.replace(/^www\./, '')
  const port = url.port ? `:${url.port}` : ''
  const path = url.pathname.replace(/\/+$/, '')
  return `${host}${port}${path}${url.search}`
}

/**
 * The addresses to try for what the reader typed, in order: https then its http twin, or an
 * explicit http address as typed and then its https twin. Empty when it isn't a web address.
 */
export function schemeVariants(input: string): string[] {
  const first = normalizeFeedUrl(input)
  if (!first) return []
  const url = new URL(first)
  const twin = new URL(first)
  twin.protocol = url.protocol === 'https:' ? 'http:' : 'https:'
  return [url.toString(), twin.toString()]
}

export function hostnameOf(input: string): string {
  try {
    return new URL(input).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * True for hosts on the reader's own machine or network: loopback, private and link-local
 * ranges, and .local / .localhost names. Literal check only; no DNS lookup.
 */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    )
  }
  if (host.includes(':')) {
    if (host === '::1' || host === '::') return true
    if (/^f[cd][0-9a-f]{0,2}:/.test(host)) return true
    if (/^fe[89ab][0-9a-f]?:/.test(host)) return true
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host)
    if (mapped) return isPrivateHost(mapped[1])
    // URL rewrites the dotted form to hex (::ffff:7f00:1), so decode that to IPv4 too.
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host)
    if (hex) {
      const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)]
      return isPrivateHost(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)
    }
  }
  return false
}
