import { fetch as undiciFetch } from 'undici'
import type { CodedError } from '../shared/errors'
import type { FetchResult } from '../shared/types'
import { isPrivateHost, isSafeExternalUrl } from '../shared/url'
import { guardedLookup } from './net/address'
import { readCapped } from './net/body'
import { chooseCharset } from './net/charset'
import { openLease, type Lease } from './net/lease'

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
// The guard lives in net/address.ts; it is re-exported so existing imports keep working.
export { guardedLookup }

/** A decoder for a label from `chooseCharset`; UTF-8 if the label is ever one it can't use. */
function decoderFor(label: string): TextDecoder {
  try {
    return new TextDecoder(label)
  } catch {
    return new TextDecoder('utf-8')
  }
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
  // One deadline for the whole fetch: every hop and the body share it.
  const deadline = AbortSignal.timeout(timeoutMs)
  // Local-network access belongs to the address the reader typed, never to where it redirects.
  let allowedHost: string | null = null
  if (allowPrivate && isSafeExternalUrl(url)) allowedHost = new URL(url).hostname
  let current = url
  // The validators belong to the address they came from; a redirect elsewhere never sees them.
  const validators: Record<string, string> = {}
  if (isHeaderValue(ifNoneMatch)) validators['If-None-Match'] = ifNoneMatch
  if (isHeaderValue(ifModifiedSince)) validators['If-Modified-Since'] = ifModifiedSince
  const firstOrigin = originOf(url)
  // The lease of the hop in flight: it chooses the hop's connection and reads its failure.
  let lease: Lease | undefined
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isSafeExternalUrl(current)) return fail({ code: 'not-web-address' }, 0, current)
      const host = new URL(current).hostname
      if (host !== allowedHost && isPrivateHost(host)) {
        return fail({ code: 'private-network' }, 0, current)
      }
      const init = {
        redirect: 'manual' as const,
        // The shared deadline, not the lease's signal, so the body read stays tied to it.
        signal: deadline,
        headers: {
          ...(expect === 'page' ? PAGE_HEADERS : FEED_HEADERS),
          ...(originOf(current) === firstOrigin ? validators : {})
        }
      }
      // The real path picks its connection per hop through a lease: direct (through the guarded
      // lookup), or the reader's proxy. The address the reader typed on their own network is
      // always direct. Tests inject their own fetch, which skips the router and the dispatcher.
      // Each hop's lease only chooses the connection and reads the failure; its own signal goes
      // unused (the shared deadline is passed instead). Release the last hop's before opening.
      lease?.release()
      lease = openLease(new URL(current), { privateHost: allowedHost }, { deadline })
      let res: Response
      if (fetchImpl) {
        res = await fetchImpl(current, init)
      } else {
        const { dispatcher } = await lease.route()
        res = (await undiciFetch(current, { ...init, dispatcher })) as unknown as Response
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
      const { bytes, truncated } = await readCapped(res.body, maxBytes, 'truncate')
      // The body is decoded here, once: by its BOM, else the header, else the XML prolog, else a
      // `<meta charset>`, else UTF-8, with valid UTF-8 beating a legacy label (net/charset.ts).
      // The parser only ever sees text, so the prolog's encoding is read here or nowhere.
      const decoder = decoderFor(chooseCharset({ bytes, contentType: rawType, expect }))
      const result: FetchResult = {
        ok: res.ok,
        status: res.status,
        url: res.url || current,
        contentType: rawType.split(';')[0].trim().toLowerCase(),
        body: decoder.decode(bytes)
      }
      if (truncated) result.truncated = true
      // Cloudflare marks a page it answered with a JavaScript challenge. Raven doesn't try to get
      // past it; the code lets the reader be told why the page can't be fetched.
      if (!res.ok && expect === 'page' && res.headers.get('cf-mitigated') === 'challenge') {
        result.error = { code: 'human-check' }
      }
      if (res.ok && etag) result.etag = etag
      if (res.ok && lastModified) result.lastModified = lastModified
      return result
    }
    return fail({ code: 'too-many-redirects' }, 0, current)
  } catch (error) {
    const read = lease ? lease.classify(error) : 'network'
    // There is no caller signal, so `caller-abort` can't happen; if it ever did, it is a stop.
    const code = read === 'caller-abort' ? 'timeout' : read
    if (code === 'network') logFailure(current, error)
    return fail({ code })
  } finally {
    lease?.release()
  }
}
