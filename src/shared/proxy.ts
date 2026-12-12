// The proxy rules that need no Electron and no network: repairing the saved choice, the bypass
// list, reading the system's answer, and deciding the route for one address. Main uses it to pick
// a connection; the Chromium session config is built from the same parsed values.
import type { ProxyMode, ProxyPrefs, ProxyProtocol } from './types'

export const DEFAULT_BYPASS = 'localhost, 127.0.0.1'
const MODES: readonly ProxyMode[] = ['none', 'system', 'manual']
const PROTOCOLS: readonly ProxyProtocol[] = ['http', 'https', 'socks5']
/** Longest host or username kept; Settings stops longer ones too. */
export const PROXY_MAX_FIELD = 256
/** Longest bypass list kept. */
export const PROXY_MAX_BYPASS = 2000
const HOST_SHAPE = /^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/i

export type Route =
  | { kind: 'direct' }
  | { kind: 'proxy'; protocol: ProxyProtocol; host: string; port: number }
  | { kind: 'blocked'; code: 'proxy-config' }

const validPort = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535

/** Repairs one field at a time: whatever isn't usable falls back to the default. */
export function repairProxyPrefs(value: unknown): ProxyPrefs {
  const o = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const text = (v: unknown, max: number, fallback: string): string =>
    typeof v === 'string' && v.length <= max ? v.trim() : fallback
  return {
    mode: MODES.includes(o.mode as ProxyMode) ? (o.mode as ProxyMode) : 'none',
    protocol: PROTOCOLS.includes(o.protocol as ProxyProtocol)
      ? (o.protocol as ProxyProtocol)
      : 'http',
    host: text(o.host, PROXY_MAX_FIELD, ''),
    port: validPort(o.port) ? o.port : null,
    username: text(o.username, PROXY_MAX_FIELD, ''),
    hasPassword: typeof o.hasPassword === 'boolean' ? o.hasPassword : false,
    bypass:
      typeof o.bypass === 'string' && o.bypass.length <= PROXY_MAX_BYPASS
        ? o.bypass
        : DEFAULT_BYPASS
  }
}

/** Whether the manual fields name a proxy Raven can connect to. */
export function proxyUsable(prefs: Pick<ProxyPrefs, 'host' | 'port'>): boolean {
  return HOST_SHAPE.test(prefs.host) && validPort(prefs.port)
}

// ── bypass list ──────────────────────────────────────────────────────────────

/** `source` is the entry in the form Chromium reads too, so one parsed list serves both sides. */
export type BypassRule = { source: string } & (
  | { kind: 'host'; host: string }
  | { kind: 'suffix'; suffix: string }
  | { kind: 'cidr'; base: number; mask: number }
)

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

function ipv4ToInt(text: string): number | null {
  const m = IPV4.exec(text)
  if (!m) return null
  let n = 0
  for (const part of m.slice(1)) {
    const octet = Number(part)
    if (octet > 255) return null
    n = n * 256 + octet
  }
  return n
}

const bareHost = (host: string): string => host.replace(/^\[|\]$/g, '').toLowerCase()

/** Reads the list; entries it doesn't understand (a port, a bad prefix length) are dropped. */
export function parseBypass(text: string): BypassRule[] {
  const rules: BypassRule[] = []
  for (const raw of text.split(/[\s,]+/)) {
    if (!raw) continue
    const entry = raw.toLowerCase()
    const slash = entry.indexOf('/')
    if (slash >= 0) {
      const base = ipv4ToInt(entry.slice(0, slash))
      const bits = /^\d{1,2}$/.test(entry.slice(slash + 1)) ? Number(entry.slice(slash + 1)) : NaN
      if (base === null || !(bits >= 0 && bits <= 32)) continue
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
      rules.push({ kind: 'cidr', source: entry, base: (base & mask) >>> 0, mask })
      continue
    }
    if (entry.startsWith('*.') || entry.startsWith('.')) {
      const suffix = entry.replace(/^\*?\./, '')
      if (/^[a-z0-9.-]+$/.test(suffix) && suffix) {
        rules.push({ kind: 'suffix', source: `*.${suffix}`, suffix })
      }
      continue
    }
    const host = bareHost(entry)
    if (/^[a-z0-9.-]+$/.test(host)) rules.push({ kind: 'host', source: host, host })
    else if (/^[0-9a-f:]+$/.test(host)) rules.push({ kind: 'host', source: `[${host}]`, host })
  }
  return rules
}

export function matchesBypass(host: string, rules: readonly BypassRule[]): boolean {
  const h = bareHost(host)
  const ip = ipv4ToInt(h)
  return rules.some((rule) => {
    if (rule.kind === 'host') return rule.host === h
    if (rule.kind === 'suffix') return h.endsWith(`.${rule.suffix}`)
    return ip !== null && (ip & rule.mask) >>> 0 === rule.base
  })
}

/** `localhost`, its subdomains and loopback addresses: a proxy can't reach the reader's own machine. */
export function isLoopbackHost(host: string): boolean {
  const h = bareHost(host)
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1') return true
  const ip = ipv4ToInt(h)
  return ip !== null && ip >>> 24 === 127
}

// ── system answer ────────────────────────────────────────────────────────────

export type SystemAnswer =
  { kind: 'direct' } | { kind: 'unsupported' } | (Route & { kind: 'proxy' })

const SYSTEM_SCHEMES: Record<string, ProxyProtocol> = {
  PROXY: 'http',
  HTTP: 'http',
  HTTPS: 'https',
  SOCKS5: 'socks5'
}

/**
 * Reads a Chromium proxy answer ("DIRECT", "PROXY host:port; DIRECT", "SOCKS5 host:port"). Only
 * the first entry counts: there is no silent failover to the next one. SOCKS4 and anything else
 * is unsupported.
 */
export function parseSystemAnswer(answer: string): SystemAnswer {
  const first = (answer ?? '').split(';')[0].trim()
  if (first.toUpperCase() === 'DIRECT') return { kind: 'direct' }
  const m = /^([A-Za-z0-9]+)\s+(\S+)$/.exec(first)
  const protocol = m ? SYSTEM_SCHEMES[m[1].toUpperCase()] : undefined
  if (!m || !protocol) return { kind: 'unsupported' }
  const colon = m[2].lastIndexOf(':')
  const host = colon > 0 ? m[2].slice(0, colon) : ''
  const port = colon > 0 ? Number(m[2].slice(colon + 1)) : NaN
  if (!HOST_SHAPE.test(host) || !validPort(port)) return { kind: 'unsupported' }
  return { kind: 'proxy', protocol, host, port }
}

// ── the route ────────────────────────────────────────────────────────────────

const blocked: Route = { kind: 'blocked', code: 'proxy-config' }

/** Where a request to `url` goes, given the saved choice and (for System) the system's answer. */
export function routeFor(url: string, prefs: ProxyPrefs, system?: string): Route {
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return blocked
  }
  if (isLoopbackHost(host)) return { kind: 'direct' }
  if (prefs.mode === 'none') return { kind: 'direct' }
  if (prefs.mode === 'system') {
    if (system === undefined) return blocked
    const answer = parseSystemAnswer(system)
    return answer.kind === 'unsupported' ? blocked : answer
  }
  if (!proxyUsable(prefs)) return blocked
  if (matchesBypass(host, parseBypass(prefs.bypass))) return { kind: 'direct' }
  return { kind: 'proxy', protocol: prefs.protocol, host: prefs.host, port: prefs.port as number }
}
