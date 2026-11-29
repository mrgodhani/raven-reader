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
  const trimmed = input.trim()
  if (!trimmed) return null
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
  const candidate = hasScheme ? trimmed : `https://${trimmed}`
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
  }
  return false
}
