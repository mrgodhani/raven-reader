import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import type { LookupFunction } from 'node:net'
import { Agent, fetch as undiciFetch } from 'undici'
import type { CodedError } from '../shared/errors'
import type { FetchResult } from '../shared/types'
import { isPrivateHost, isSafeExternalUrl } from '../shared/url'
import { ProxyConfigError, proxyErrorCode } from './proxy/errors'
import { proxyRouter } from './proxy/router'

const USER_AGENT = 'RavenReader/1.0 (+https://ravenreader.app)'
const ACCEPT =
  'application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5'

const PAGE_ACCEPT = 'text/html, application/xhtml+xml;q=0.9, application/xml;q=0.8, */*;q=0.5'

// An article's own web page is read the way a browser reads it. Many sites (CDNs and bot filters
// especially) answer 403 to a named feed reader or to a request with no browser headers, though
// the same page opens fine for the reader. Feeds keep the honest Raven user agent. No cookies and
// no referrer are ever sent, so nothing about the reader goes with it.
const PAGE_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const PAGE_HEADERS: Record<string, string> = {
  'User-Agent': PAGE_USER_AGENT,
  Accept: PAGE_ACCEPT,
  'Accept-Language': 'en-US,en;q=0.9',
  'Upgrade-Insecure-Requests': '1',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1'
}

const FEED_HEADERS: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: ACCEPT }

export interface FetchOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
  maxBytes?: number
  /** Allow local-network hosts; only when the reader typed such an address. */
  allowPrivate?: boolean
  /** `feed` (default) asks for feed XML or JSON; `page` asks for an HTML article page. */
  expect?: 'feed' | 'page'
  /** Sent as `If-None-Match`. Dropped if it holds anything but plain visible text. */
  ifNoneMatch?: string
  /** Sent as `If-Modified-Since`. Dropped if it holds anything but plain visible text. */
  ifModifiedSince?: string
}

const MAX_REDIRECTS = 5
const PRIVATE_REFUSED = 'RAVEN_PRIVATE'

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: string | LookupAddress[],
  family?: number
) => void
type Resolver = (
  hostname: string,
  options: { all: true },
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void
) => void

/**
 * A DNS lookup for outgoing connections that refuses private and loopback addresses, except for
 * the one host the reader typed (allowedHost). It runs at connect time, so a name can't pass a
 * check and then resolve elsewhere.
 */
export function guardedLookup(
  allowedHost: string | null,
  resolve: Resolver = dnsLookup as unknown as Resolver
): (hostname: string, options: { all?: boolean }, callback: LookupCallback) => void {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true }, (err, addresses) => {
      if (err) return callback(err)
      if (hostname !== allowedHost && addresses.some((a) => isPrivateHost(a.address))) {
        const refused: NodeJS.ErrnoException = new Error('Refused a local-network address')
        refused.code = PRIVATE_REFUSED
        return callback(refused)
      }
      if (options.all) return callback(null, addresses)
      const [first] = addresses
      return callback(null, first.address, first.family)
    })
  }
}

const agents = new Map<string | null, Agent>()
function agentFor(allowedHost: string | null): Agent {
  let agent = agents.get(allowedHost)
  if (!agent) {
    agent = new Agent({
      connect: { lookup: guardedLookup(allowedHost) as unknown as LookupFunction }
    })
    agents.set(allowedHost, agent)
  }
  return agent
}

function charsetOf(contentType: string): string | null {
  return /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? null
}

const SNIFF_BYTES = 2048

/** A `<meta charset>` or `http-equiv` label in the first bytes of a page (ASCII-compatible read). */
function metaCharset(bytes: Uint8Array): string | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, SNIFF_BYTES))
  return /<meta\s[^>]*?charset\s*=\s*["']?\s*([\w:.-]+)/i.exec(head)?.[1] ?? null
}

function decoderFor(label: string | null): TextDecoder {
  try {
    return new TextDecoder(label ?? 'utf-8')
  } catch {
    return new TextDecoder('utf-8')
  }
}

async function readCapped(
  res: Response,
  maxBytes: number
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = res.body?.getReader()
  if (!reader) return { bytes: new Uint8Array(), truncated: false }
  const chunks: Uint8Array[] = []
  let size = 0
  let truncated = false
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - size))
      size = maxBytes
      truncated = true
      await reader.cancel()
      break
    }
    chunks.push(value)
    size += value.byteLength
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { bytes, truncated }
}

const originOf = (address: string): string => {
  try {
    return new URL(address).origin
  } catch {
    return ''
  }
}

/** Any address inside a raw message, cut to its origin: no credentials, path or query. */
const scrub = (text: string): string =>
  text.replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s'"<>]+/gi, (found) => originOf(found) || '[address]')

/** The raw text of a low-level failure, for the log only. The reader sees `network`. */
function logFailure(address: string, error: unknown): void {
  const describe = (e: unknown): string =>
    e instanceof Error ? `${(e as NodeJS.ErrnoException).code ?? e.name}: ${e.message}` : String(e)
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : undefined
  const detail = cause === undefined ? describe(error) : `${describe(error)} (${describe(cause)})`
  console.warn(`Couldn’t fetch from ${originOf(address) || 'an address'}:`, scrub(detail))
}

const causeCode = (error: unknown): unknown =>
  error instanceof Error ? (error.cause as NodeJS.ErrnoException | undefined)?.code : undefined

/** A request header value that is present, short and has no line breaks or control characters. */
function isHeaderValue(value: string | undefined): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length >= 512) return false
  for (const char of value) {
    const code = char.charCodeAt(0)
    if (code < 0x20 || code === 0x7f) return false
  }
  return true
}

/**
 * One GET for feed discovery and fetching: http(s) only, redirects followed hop by hop (so a
 * public page can't bounce Raven into the local network), a hard timeout, a size cap and no
 * cookies. Failures come back as data, never as exceptions.
 */
export async function fetchText(url: string, options: FetchOptions = {}): Promise<FetchResult> {
  const {
    fetchImpl,
    timeoutMs = 15_000,
    maxBytes = 5 * 1024 * 1024,
    allowPrivate = false,
    expect = 'feed',
    ifNoneMatch,
    ifModifiedSince
  } = options
  const fail = (error: CodedError, status = 0, at = url): FetchResult => ({
    ok: false,
    status,
    url: at,
    contentType: '',
    body: '',
    error
  })
  const signal = AbortSignal.timeout(timeoutMs)
  // Local-network access belongs to the address the reader typed, never to where it redirects.
  let allowedHost: string | null = null
  if (allowPrivate && isSafeExternalUrl(url)) allowedHost = new URL(url).hostname
  let current = url
  // The validators belong to the address they came from; a redirect elsewhere never sees them.
  const validators: Record<string, string> = {}
  if (isHeaderValue(ifNoneMatch)) validators['If-None-Match'] = ifNoneMatch
  if (isHeaderValue(ifModifiedSince)) validators['If-Modified-Since'] = ifModifiedSince
  const firstOrigin = originOf(url)
  // Whether the hop in flight goes through a proxy, so a failure can be read as the proxy's.
  let viaProxy = false
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isSafeExternalUrl(current)) return fail({ code: 'not-web-address' }, 0, current)
      const host = new URL(current).hostname
      if (host !== allowedHost && isPrivateHost(host)) {
        return fail({ code: 'private-network' }, 0, current)
      }
      const init = {
        redirect: 'manual' as const,
        signal,
        headers: {
          ...(expect === 'page' ? PAGE_HEADERS : FEED_HEADERS),
          ...(originOf(current) === firstOrigin ? validators : {})
        }
      }
      // The real path picks its connection per hop: direct (through the guarded lookup), or the
      // reader's proxy. The address the reader typed on their own network is always direct. Tests
      // inject their own fetch.
      let res: Response
      if (fetchImpl) {
        res = await fetchImpl(current, init)
      } else {
        const direct = (): Agent => agentFor(allowedHost)
        const choice =
          host === allowedHost
            ? { dispatcher: direct(), proxied: false }
            : await proxyRouter().choose(current, direct)
        viaProxy = choice.proxied
        res = (await undiciFetch(current, {
          ...init,
          dispatcher: choice.dispatcher
        })) as unknown as Response
      }
      const location = res.headers.get('location')
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel()
        current = new URL(location, current).toString()
        continue
      }
      const etag = res.headers.get('etag') ?? undefined
      const lastModified = res.headers.get('last-modified') ?? undefined
      if (res.status === 304) {
        await res.body?.cancel()
        return {
          ok: true,
          status: 304,
          url: res.url || current,
          contentType: '',
          body: '',
          notModified: true,
          ...(etag ? { etag } : {}),
          ...(lastModified ? { lastModified } : {})
        }
      }
      const rawType = res.headers.get('content-type') ?? ''
      const { bytes, truncated } = await readCapped(res, maxBytes)
      // A page declares its encoding in the header or its first bytes; a feed in its XML prolog,
      // which the parser handles, so feeds keep the header-or-UTF-8 rule.
      const label = charsetOf(rawType) ?? (expect === 'page' ? metaCharset(bytes) : null)
      const decoder = decoderFor(label)
      const result: FetchResult = {
        ok: res.ok,
        status: res.status,
        url: res.url || current,
        contentType: rawType.split(';')[0].trim().toLowerCase(),
        body: decoder.decode(bytes)
      }
      if (truncated) result.truncated = true
      if (res.ok && etag) result.etag = etag
      if (res.ok && lastModified) result.lastModified = lastModified
      return result
    }
    return fail({ code: 'too-many-redirects' }, 0, current)
  } catch (error) {
    if (causeCode(error) === PRIVATE_REFUSED) return fail({ code: 'private-network' })
    if (error instanceof ProxyConfigError) return fail({ code: 'proxy-config' })
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      return fail({ code: 'timeout' })
    }
    const proxyCode = viaProxy ? proxyErrorCode(error) : null
    if (proxyCode) return fail({ code: proxyCode })
    logFailure(current, error)
    return fail({ code: 'network' })
  }
}
