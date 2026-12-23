// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:http'
import { errors } from 'undici'
import type { AddressInfo } from 'node:net'
import type { ProxyPrefs } from '../shared/types'
import { fetchText, guardedLookup } from './fetch'
import type { NetCode } from './net/classify'
import { runConnectionContract, type ConnectionHarness } from './net/contract'
import { createProxyRouter, useProxyRouter } from './proxy/router'
import { closedPort, startHttpProxy, startOrigin } from './proxy/testing/servers'

afterEach(() => {
  vi.restoreAllMocks()
})

const quietWarnings = (): ReturnType<typeof vi.spyOn> =>
  vi.spyOn(console, 'warn').mockImplementation(() => {})

function stubResponse(
  body: string,
  init: { status?: number; url?: string; contentType?: string } = {}
) {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { 'content-type': init.contentType ?? 'text/html; charset=utf-8' }
  })
}

describe('fetchText', () => {
  it('refuses anything that is not an http(s) address, without fetching', async () => {
    const fetchImpl = vi.fn()
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'ftp://x.example', 'nope']) {
      expect(await fetchText(url, { fetchImpl })).toMatchObject({
        ok: false,
        status: 0,
        error: { code: 'not-web-address' }
      })
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('returns the body, status, content type and final address', async () => {
    const res = stubResponse('<rss/>', { contentType: 'application/rss+xml' })
    Object.defineProperty(res, 'url', { value: 'https://site.example/feed/' })
    const fetchImpl = vi.fn().mockResolvedValue(res)
    const result = await fetchText('https://site.example/feed', { fetchImpl })
    expect(result).toEqual({
      ok: true,
      status: 200,
      url: 'https://site.example/feed/',
      contentType: 'application/rss+xml',
      body: '<rss/>'
    })
    const [, init] = fetchImpl.mock.calls[0]
    expect(init.redirect).toBe('manual')
    expect(init.headers['User-Agent']).toMatch(/RavenReader/)
  })

  it('asks for HTML first when it expects a page, and for a feed otherwise', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => stubResponse('<p>x</p>'))
    await fetchText('https://site.example/post', { fetchImpl, expect: 'page' })
    await fetchText('https://site.example/feed', { fetchImpl })
    await fetchText('https://site.example/feed', { fetchImpl, expect: 'feed' })
    const accept = fetchImpl.mock.calls.map(([, init]) => init.headers.Accept as string)
    expect(accept[0]).toMatch(/^text\/html, application\/xhtml\+xml/)
    expect(accept[0]).not.toMatch(/rss/)
    expect(accept[1]).toMatch(/^application\/rss\+xml/)
    expect(accept[2]).toBe(accept[1])
  })

  describe('request headers for a page', () => {
    const headersFor = async (expectKind?: 'page' | 'feed'): Promise<Record<string, string>> => {
      const fetchImpl = vi.fn().mockImplementation(async () => stubResponse('<p>x</p>'))
      await fetchText('https://site.example/post', { fetchImpl, expect: expectKind })
      return fetchImpl.mock.calls[0][1].headers
    }

    it('identifies as a desktop browser, since many sites refuse a feed reader’s page requests', async () => {
      const headers = await headersFor('page')
      expect(headers['User-Agent']).toMatch(/^Mozilla\/5\.0 .*Chrome\/\d+/)
      expect(headers['User-Agent']).not.toMatch(/Electron|RavenReader/)
    })

    it('sends the headers a browser sends with a top-level navigation', async () => {
      const headers = await headersFor('page')
      expect(headers['Accept-Language']).toMatch(/^en/)
      expect(headers['Upgrade-Insecure-Requests']).toBe('1')
      expect(headers['Sec-Fetch-Dest']).toBe('document')
      expect(headers['Sec-Fetch-Mode']).toBe('navigate')
      expect(headers['Sec-Fetch-Site']).toBe('none')
    })

    it('never sends cookies or a referrer for a page', async () => {
      const headers = await headersFor('page')
      expect(headers).not.toHaveProperty('Cookie')
      expect(headers).not.toHaveProperty('Referer')
    })

    it('keeps the honest Raven user agent for feeds', async () => {
      for (const kind of [undefined, 'feed' as const]) {
        const headers = await headersFor(kind)
        expect(headers['User-Agent']).toMatch(/RavenReader/)
        expect(headers).not.toHaveProperty('Sec-Fetch-Dest')
      }
    })
  })

  describe('a site that checks for a human visitor', () => {
    const challenged = (mitigated?: string, status = 403) =>
      vi.fn().mockResolvedValue(
        new Response('<title>Just a moment...</title>', {
          status,
          headers: {
            'content-type': 'text/html',
            ...(mitigated ? { 'cf-mitigated': mitigated } : {})
          }
        })
      )

    it('names the check when a page is refused with one, and keeps the status', async () => {
      const result = await fetchText('https://site.example/post', {
        fetchImpl: challenged('challenge'),
        expect: 'page'
      })
      expect(result).toMatchObject({ ok: false, status: 403, error: { code: 'human-check' } })
    })

    it('leaves any other refusal as its HTTP status', async () => {
      for (const mitigated of [undefined, 'block']) {
        const result = await fetchText('https://site.example/post', {
          fetchImpl: challenged(mitigated),
          expect: 'page'
        })
        expect(result).toMatchObject({ ok: false, status: 403 })
        expect(result).not.toHaveProperty('error')
      }
    })

    it('does not call a page that loaded a refusal', async () => {
      const result = await fetchText('https://site.example/post', {
        fetchImpl: challenged('challenge', 200),
        expect: 'page'
      })
      expect(result.ok).toBe(true)
      expect(result).not.toHaveProperty('error')
    })

    it('leaves a feed’s refusal as its HTTP status', async () => {
      const result = await fetchText('https://site.example/feed', {
        fetchImpl: challenged('challenge')
      })
      expect(result).toMatchObject({ ok: false, status: 403 })
      expect(result).not.toHaveProperty('error')
    })
  })

  describe('decoding a page', () => {
    const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values)
    const page = (head: string, tail: Uint8Array, contentType: string): Response => {
      const prefix = new TextEncoder().encode(head)
      const all = new Uint8Array(prefix.length + tail.length)
      all.set(prefix)
      all.set(tail, prefix.length)
      return new Response(all, { headers: { 'content-type': contentType } })
    }
    const run = async (res: Response) =>
      (
        await fetchText('https://site.example/p', {
          fetchImpl: vi.fn().mockResolvedValue(res),
          expect: 'page'
        })
      ).body

    it('uses the HTTP charset first', async () => {
      // 0xE9 is é in windows-1252.
      const res = page(
        '<meta charset="utf-8"><p>caf',
        bytes(0xe9, 0x3c, 0x2f, 0x70, 0x3e),
        'text/html; charset=windows-1252'
      )
      expect(await run(res)).toContain('café')
    })

    it('reads <meta charset> from the first bytes when the header has none', async () => {
      const res = page(
        '<html><head><meta charset="windows-1252"></head><p>caf',
        bytes(0xe9),
        'text/html'
      )
      expect(await run(res)).toContain('café')
    })

    it('reads http-equiv Content-Type, here shift_jis', async () => {
      // "日本語" in Shift_JIS.
      const res = page(
        '<head><meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS"></head><p>',
        bytes(0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea),
        'text/html'
      )
      expect(await run(res)).toContain('日本語')
    })

    it('falls back to UTF-8, and to UTF-8 for an unknown label', async () => {
      const utf8 = new Response('<p>日本語</p>', { headers: { 'content-type': 'text/html' } })
      expect(await run(utf8)).toContain('日本語')
      const odd = new Response('<meta charset="nonsense"><p>é</p>', {
        headers: { 'content-type': 'text/html' }
      })
      expect(await run(odd)).toContain('é')
    })

    it('does not sniff the body for a feed', async () => {
      const res = page(
        '<?xml version="1.0"?><meta charset="windows-1252">',
        bytes(0xe9),
        'application/xml'
      )
      const result = await fetchText('https://site.example/f', {
        fetchImpl: vi.fn().mockResolvedValue(res)
      })
      expect(result.body).not.toContain('café')
      expect(result.body).toContain('\ufffd')
    })
  })

  describe('conditional requests', () => {
    it('sends If-None-Match and If-Modified-Since, and returns the validators it gets back', async () => {
      const res = new Response('<rss/>', {
        status: 200,
        headers: {
          'content-type': 'application/rss+xml',
          etag: '"abc"',
          'last-modified': 'Tue, 01 Dec 2026 10:00:00 GMT'
        }
      })
      const fetchImpl = vi.fn().mockResolvedValue(res)
      const result = await fetchText('https://site.example/feed', {
        fetchImpl,
        ifNoneMatch: '"old"',
        ifModifiedSince: 'Mon, 30 Nov 2026 10:00:00 GMT'
      })
      const [, init] = fetchImpl.mock.calls[0]
      expect(init.headers['If-None-Match']).toBe('"old"')
      expect(init.headers['If-Modified-Since']).toBe('Mon, 30 Nov 2026 10:00:00 GMT')
      expect(result).toMatchObject({
        ok: true,
        etag: '"abc"',
        lastModified: 'Tue, 01 Dec 2026 10:00:00 GMT'
      })
    })

    it('sends neither header when it was given nothing', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(stubResponse('<rss/>'))
      await fetchText('https://site.example/feed', { fetchImpl })
      const [, init] = fetchImpl.mock.calls[0]
      expect(init.headers).not.toHaveProperty('If-None-Match')
      expect(init.headers).not.toHaveProperty('If-Modified-Since')
    })

    it('reports a 304 as a good result with no body', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(new Response(null, { status: 304, headers: { etag: '"abc"' } }))
      const result = await fetchText('https://site.example/feed', {
        fetchImpl,
        ifNoneMatch: '"abc"'
      })
      expect(result).toMatchObject({
        ok: true,
        status: 304,
        notModified: true,
        body: '',
        etag: '"abc"'
      })
    })

    it('drops header values that could split a request', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(stubResponse('<rss/>'))
      await fetchText('https://site.example/feed', {
        fetchImpl,
        ifNoneMatch: '"a"\r\nX-Evil: 1'
      })
      const [, init] = fetchImpl.mock.calls[0]
      expect(init.headers).not.toHaveProperty('If-None-Match')
    })

    it('does not send the validators to a different origin after a redirect', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(null, { status: 302, headers: { location: 'https://other.example/feed' } })
        )
        .mockResolvedValueOnce(stubResponse('<rss/>'))
      await fetchText('https://site.example/feed', { fetchImpl, ifNoneMatch: '"abc"' })
      expect(fetchImpl.mock.calls[0][1].headers['If-None-Match']).toBe('"abc"')
      expect(fetchImpl.mock.calls[1][1].headers).not.toHaveProperty('If-None-Match')
    })
  })

  it('reports HTTP errors as not ok, keeping the status', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(stubResponse('missing', { status: 404 }))
    expect(await fetchText('https://site.example/x', { fetchImpl })).toMatchObject({
      ok: false,
      status: 404
    })
  })

  it('stops reading at the size limit', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(stubResponse('a'.repeat(5000)))
    const result = await fetchText('https://site.example/', { fetchImpl, maxBytes: 1000 })
    expect(result.body.length).toBe(1000)
    expect(result.truncated).toBe(true)
  })

  it('turns network failures and timeouts into codes', async () => {
    quietWarnings()
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    expect(await fetchText('https://site.example/', { fetchImpl })).toMatchObject({
      ok: false,
      status: 0,
      error: { code: 'network' }
    })
    for (const name of ['TimeoutError', 'AbortError']) {
      const slow = vi
        .fn()
        .mockRejectedValue(Object.assign(new Error('The operation was aborted'), { name }))
      expect(await fetchText('https://site.example/', { fetchImpl: slow })).toMatchObject({
        ok: false,
        error: { code: 'timeout' }
      })
    }
  })

  it('maps any low-level failure to network, even one with no message', async () => {
    quietWarnings()
    const dns = Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('getaddrinfo ENOTFOUND site.example'), { code: 'ENOTFOUND' })
    })
    for (const thrown of [dns, new Error(''), 'a string', undefined]) {
      const fetchImpl = vi.fn().mockRejectedValue(thrown)
      const result = await fetchText('https://site.example/', { fetchImpl })
      expect(result.error, String(thrown)).toEqual({ code: 'network' })
    }
  })

  it('logs the raw failure once, without the address’s credentials, path or query', async () => {
    const warn = quietWarnings()
    const address = 'https://me:hunter2@site.example/private/feed?token=s3cret'
    const failures: [unknown, string][] = [
      [
        Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('connect ECONNREFUSED 203.0.113.9:443'), {
            code: 'ECONNREFUSED'
          })
        }),
        'ECONNREFUSED'
      ],
      // fetch refuses credentials in a URL with a message that quotes the whole URL.
      [
        new TypeError(
          `Request cannot be constructed from a URL that includes credentials: ${address}`
        ),
        'credentials'
      ]
    ]
    for (const [thrown, raw] of failures) {
      warn.mockClear()
      await fetchText(address, { fetchImpl: vi.fn().mockRejectedValue(thrown) })
      expect(warn).toHaveBeenCalledTimes(1)
      const logged = warn.mock.calls[0].map(String).join(' ')
      expect(logged).toContain(raw)
      expect(logged).toContain('site.example')
      for (const secret of ['hunter2', 'me:', 's3cret', 'token', '/private']) {
        expect(logged, raw).not.toContain(secret)
      }
    }
  })

  it('keeps known failures out of the log', async () => {
    const warn = quietWarnings()
    const slow = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('aborted'), { name: 'TimeoutError' }))
    await fetchText('https://site.example/', { fetchImpl: slow })
    await fetchText('ftp://site.example/', { fetchImpl: slow })
    await fetchText('http://10.0.0.1/', { fetchImpl: slow })
    expect(warn).not.toHaveBeenCalled()
  })

  it('reports a connection refused by the private-network guard as private-network', async () => {
    const warn = quietWarnings()
    const refused = Object.assign(new Error('refused'), { code: 'RAVEN_PRIVATE' })
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(Object.assign(new TypeError('fetch failed'), { cause: refused }))
    expect(await fetchText('https://evil.example/', { fetchImpl })).toMatchObject({
      ok: false,
      error: { code: 'private-network' }
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('leaves the error out of an HTTP error status, which carries its own status', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(stubResponse('down', { status: 503 }))
    const result = await fetchText('https://site.example/', { fetchImpl })
    expect(result).toMatchObject({ ok: false, status: 503 })
    expect(result).not.toHaveProperty('error')
  })

  it('refuses local-network addresses unless the reader typed one', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(stubResponse('<rss/>'))
    expect(await fetchText('http://192.168.1.20/feed', { fetchImpl })).toMatchObject({
      ok: false,
      error: { code: 'private-network' }
    })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(
      await fetchText('http://192.168.1.20/feed', { fetchImpl, allowPrivate: true })
    ).toMatchObject({ ok: true })
  })

  it('follows redirects one hop at a time and stops at a local-network hop', async () => {
    const redirect = (location: string): Response =>
      new Response(null, { status: 302, headers: { location } })
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(redirect('https://www.site.example/feed'))
      .mockResolvedValueOnce(stubResponse('<rss/>', { contentType: 'application/rss+xml' }))
    const ok = await fetchText('https://site.example/feed', { fetchImpl })
    expect(ok).toMatchObject({ ok: true, url: 'https://www.site.example/feed', body: '<rss/>' })
    expect(fetchImpl).toHaveBeenCalledTimes(2)

    const sneaky = vi.fn().mockResolvedValueOnce(redirect('http://127.0.0.1:8080/admin'))
    expect(await fetchText('https://site.example/feed', { fetchImpl: sneaky })).toMatchObject({
      ok: false,
      error: { code: 'private-network' }
    })
    expect(sneaky).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['[::ffff:7f00:1]', 'loopback'],
    ['[::ffff:a9fe:a9fe]', 'cloud metadata']
  ])('refuses the hex IPv4-mapped IPv6 literal %s (%s) without fetching', async (host) => {
    const fetchImpl = vi.fn().mockResolvedValue(stubResponse('<rss/>'))
    const result = await fetchText(`http://${host}:8080/feed`, { fetchImpl })
    expect(result).toMatchObject({ ok: false, error: { code: 'private-network' } })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refuses a redirect to a hex IPv4-mapped IPv6 literal at that hop', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: 'http://[::ffff:7f00:1]/' } })
      )
      .mockResolvedValue(stubResponse('<rss/>'))
    expect(await fetchText('https://site.example/feed', { fetchImpl })).toMatchObject({
      ok: false,
      error: { code: 'private-network' }
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('fetches a typed hex-mapped literal, but scopes it to that exact host on redirect', async () => {
    const ok = vi.fn().mockResolvedValue(stubResponse('<rss/>'))
    expect(
      await fetchText('http://[::ffff:7f00:1]:8080/feed', { fetchImpl: ok, allowPrivate: true })
    ).toMatchObject({ ok: true })
    expect(ok).toHaveBeenCalledTimes(1)

    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: 'http://[::ffff:a00:1]/' } })
      )
      .mockResolvedValue(stubResponse('<rss/>'))
    expect(
      await fetchText('http://[::ffff:7f00:1]:8080/feed', { fetchImpl, allowPrivate: true })
    ).toMatchObject({ ok: false, error: { code: 'private-network' } })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('matches a bracketed IPv6 scoped host against the hop hostname', async () => {
    // guardedLookup never runs for a literal IP, so the bracket form there does not matter; this
    // pins that the typed host and each hop's URL.hostname compare equal.
    const fetchImpl = vi.fn().mockResolvedValue(stubResponse('<rss/>'))
    expect(
      await fetchText('http://[fd00::1]/feed', { fetchImpl, allowPrivate: true })
    ).toMatchObject({ ok: true })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('gives up after too many redirects', async () => {
    const loop = vi.fn(
      async () =>
        new Response(null, { status: 301, headers: { location: 'https://site.example/a' } })
    )
    expect(await fetchText('https://site.example/a', { fetchImpl: loop })).toMatchObject({
      ok: false,
      error: { code: 'too-many-redirects' }
    })
  })
})

describe('guardedLookup', () => {
  type Resolved = { address: string; family: number }[]
  const resolver =
    (addresses: Resolved) =>
    (_host: string, _opts: unknown, cb: (err: Error | null, all: Resolved) => void): void =>
      cb(null, addresses)

  it('refuses a public name that resolves into the local network', async () => {
    const lookup = guardedLookup(null, resolver([{ address: '127.0.0.1', family: 4 }]))
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) =>
      lookup('evil.example', {}, (e) => resolve(e))
    )
    expect(err?.code).toBe('RAVEN_PRIVATE')
  })

  it('refuses when any resolved address is private', async () => {
    const lookup = guardedLookup(
      null,
      resolver([
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 }
      ])
    )
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) =>
      lookup('mixed.example', {}, (e) => resolve(e))
    )
    expect(err?.code).toBe('RAVEN_PRIVATE')
  })

  it('passes public addresses through, in either callback shape', async () => {
    const lookup = guardedLookup(null, resolver([{ address: '93.184.216.34', family: 4 }]))
    const single = await new Promise<unknown[]>((resolve) =>
      lookup('site.example', {}, (...args) => resolve(args))
    )
    expect(single).toEqual([null, '93.184.216.34', 4])
    const all = await new Promise<unknown[]>((resolve) =>
      lookup('site.example', { all: true }, (...args) => resolve(args))
    )
    expect(all).toEqual([null, [{ address: '93.184.216.34', family: 4 }]])
  })

  it('allows the local network when the reader typed such an address', async () => {
    const lookup = guardedLookup('nas.example', resolver([{ address: '192.168.1.20', family: 4 }]))
    const args = await new Promise<unknown[]>((resolve) =>
      lookup('nas.example', {}, (...a) => resolve(a))
    )
    expect(args).toEqual([null, '192.168.1.20', 4])
  })
})
describe('private access stays with the address the reader gave', () => {
  it('lets a typed local host through but not a redirect to another local host', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: 'http://10.0.0.9/admin' } })
      )
    expect(
      await fetchText('http://192.168.1.20/feed', { fetchImpl, allowPrivate: true })
    ).toMatchObject({
      ok: false,
      error: { code: 'private-network' }
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('allows a private resolution only for the named host', async () => {
    const lookup = guardedLookup('nas.example', (_h, _o, cb) =>
      cb(null, [{ address: '192.168.1.20', family: 4 }])
    )
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) =>
      lookup('other.example', {}, (e) => resolve(e))
    )
    expect(err?.code).toBe('RAVEN_PRIVATE')
  })
})

describe('fetchText on a real connection', () => {
  afterEach(() => {
    useProxyRouter(null)
  })

  it('refuses an IPv4-mapped IPv6 loopback address without connecting', async () => {
    let requests = 0
    const server = createServer((_req, res) => {
      requests += 1
      res.end('<html></html>')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      const result = await fetchText(`http://[::ffff:7f00:1]:${port}/feed`)
      expect(result).toMatchObject({ ok: false, error: { code: 'private-network' } })
      expect(requests).toBe(0)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('fetchText on a real connection: the size cap', () => {
  afterEach(() => {
    useProxyRouter(null)
  })

  it('cancels the body at the cap and the server sees the connection close', async () => {
    const timers = new Set<NodeJS.Timeout>()
    let closed!: () => void
    const serverSawClose = new Promise<void>((resolve) => (closed = resolve))
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      const chunk = 'a'.repeat(4096)
      res.write(chunk)
      const tick = setInterval(() => res.write(chunk), 20)
      timers.add(tick)
      res.on('close', () => {
        clearInterval(tick)
        closed()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      const result = await fetchText(`http://127.0.0.1:${port}/`, {
        allowPrivate: true,
        maxBytes: 1024,
        timeoutMs: 3000
      })
      expect(result).toMatchObject({ ok: true, truncated: true })
      expect(result.ok && result.body.length).toBe(1024)
      // The endless body is released at the cap, not drained: the server's side closes promptly.
      const timeout = new Promise<string>((resolve) => {
        const t = setTimeout(() => resolve('still open'), 1000)
        timers.add(t)
      })
      expect(await Promise.race([serverSawClose.then(() => 'closed'), timeout])).toBe('closed')
    } finally {
      for (const t of timers) {
        clearInterval(t)
        clearTimeout(t)
      }
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('fetchText through a proxy', () => {
  const cleanup: (() => Promise<void>)[] = []
  afterEach(async () => {
    useProxyRouter(null)
    for (const c of cleanup.splice(0)) await c()
  })

  const prefs = (over: Partial<ProxyPrefs>): ProxyPrefs => ({
    mode: 'manual',
    protocol: 'http',
    host: '127.0.0.1',
    port: 1,
    username: '',
    hasPassword: false,
    bypass: 'localhost, 127.0.0.1',
    ...over
  })
  function install(p: ProxyPrefs, password?: string): void {
    const router = createProxyRouter({
      getPassword: async () => password,
      resolveSystem: async () => 'DIRECT'
    })
    router.setPrefs(p)
    useProxyRouter(router)
    cleanup.push(() => router.close())
  }
  const track = <T extends { close(): Promise<void> }>(s: T): T => {
    cleanup.push(s.close)
    return s
  }

  it('reaches a host only the proxy can resolve, and the proxy sees the address', async () => {
    const origin = track(await startOrigin('<rss/>'))
    const proxy = track(await startHttpProxy(origin.port))
    install(prefs({ port: proxy.port }))
    const result = await fetchText(`http://feeds.example.test:${origin.port}/feed`)
    expect(result).toMatchObject({ ok: true, status: 200, body: '<rss/>' })
    expect(proxy.seen.connects).toEqual([`feeds.example.test:${origin.port}`])
  })

  it('still refuses a local-network address by name, and the proxy sees nothing', async () => {
    const proxy = track(await startHttpProxy(1))
    install(prefs({ port: proxy.port }))
    const result = await fetchText('http://192.168.1.5/feed')
    expect(result).toMatchObject({ ok: false, error: { code: 'private-network' } })
    expect(proxy.seen.connects).toEqual([])
  })

  it('connects directly for a typed local-network address, never through the proxy', async () => {
    const origin = track(await startOrigin('direct'))
    const proxy = track(await startHttpProxy(origin.port))
    install(prefs({ port: proxy.port, bypass: '' }))
    const result = await fetchText(`http://127.0.0.1:${origin.port}/feed`, { allowPrivate: true })
    expect(result).toMatchObject({ ok: true, body: 'direct' })
    expect(proxy.seen.connects).toEqual([])
  })

  it('never asks the router about the address the reader typed, even a non-loopback one', async () => {
    const router = createProxyRouter({
      getPassword: async () => undefined,
      resolveSystem: async () => 'DIRECT'
    })
    router.setPrefs(prefs({ port: 9, bypass: '' }))
    const choose = vi.spyOn(router, 'choose')
    useProxyRouter(router)
    cleanup.push(() => router.close())
    quietWarnings()
    await fetchText('http://192.168.1.5:9/feed', { allowPrivate: true, timeoutMs: 500 })
    expect(choose).not.toHaveBeenCalled()
  })

  it('gives proxy-unreachable for a closed proxy and proxy-auth for a refusal, never going direct', async () => {
    const origin = track(await startOrigin())
    install(prefs({ port: await closedPort() }))
    expect(await fetchText(`http://feeds.example.test:${origin.port}/f`)).toMatchObject({
      ok: false,
      error: { code: 'proxy-unreachable' }
    })
    const proxy = track(await startHttpProxy(origin.port, { username: 'u', password: 'right' }))
    install(prefs({ port: proxy.port, username: 'u', hasPassword: true }), 'wrong-secret')
    const warn = quietWarnings()
    const refused = await fetchText(`http://feeds.example.test:${origin.port}/f`)
    expect(refused).toMatchObject({ ok: false, error: { code: 'proxy-auth' } })
    expect(JSON.stringify([refused, warn.mock.calls])).not.toContain('wrong-secret')
    expect(origin.seen.requests).toBe(0)
  })

  it('gives proxy-config for an unusable manual proxy', async () => {
    install(prefs({ host: '' }))
    expect(await fetchText('https://feeds.example.test/f')).toMatchObject({
      ok: false,
      error: { code: 'proxy-config' }
    })
  })

  it('chooses again at every redirect hop', async () => {
    // The proxy forwards to a site that bounces to a host on the bypass list.
    const site = track(await startRedirector('http://direct.test:9/next'))
    const proxy = track(await startHttpProxy(site.port))
    const router = createProxyRouter({
      getPassword: async () => undefined,
      resolveSystem: async () => 'DIRECT'
    })
    router.setPrefs(prefs({ port: proxy.port, bypass: 'direct.test' }))
    const choose = vi.spyOn(router, 'choose')
    useProxyRouter(router)
    cleanup.push(() => router.close())
    quietWarnings()
    await fetchText(`http://a.example.test:${site.port}/start`)
    const hosts = choose.mock.calls.map((call) => new URL(call[0]).hostname)
    expect(hosts).toEqual(['a.example.test', 'direct.test'])
    // Only the first hop went through the proxy.
    expect(proxy.seen.connects).toEqual([`a.example.test:${site.port}`])
  })
})

/** A server whose every answer is a redirect, standing in for a site that bounces to another host. */
async function startRedirector(to: string): Promise<{ port: number; close(): Promise<void> }> {
  const server = createServer((_req, res) => {
    res.writeHead(302, { location: to }).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  }
}

describe('characterisation: fetchText', () => {
  afterEach(() => {
    useProxyRouter(null)
  })

  it('keeps one deadline across a redirect and a slow body', async () => {
    const timers = new Set<NodeJS.Timeout>()
    const server = createServer((req, res) => {
      if (req.url === '/first') {
        // No single phase is long, and the body is finite: a deadline per hop (500 ms each) would
        // succeed. The redirect takes 350 ms, then the body 400 ms more: 750 ms in all.
        timers.add(setTimeout(() => res.writeHead(302, { location: '/second' }).end(), 350))
        return
      }
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.write('x')
      let left = 3
      const tick = setInterval(() => {
        if (left-- > 0) res.write('x')
        else {
          clearInterval(tick)
          res.end()
        }
      }, 100)
      timers.add(tick as unknown as NodeJS.Timeout)
      res.on('close', () => clearInterval(tick))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      const started = Date.now()
      const result = await fetchText(`http://127.0.0.1:${port}/first`, {
        allowPrivate: true,
        timeoutMs: 500
      })
      expect(result).toMatchObject({ ok: false, status: 0, error: { code: 'timeout' } })
      expect(Date.now() - started).toBeLessThan(2_000)
    } finally {
      for (const t of timers) clearTimeout(t)
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('reads a 3xx with no Location as a response, not an error', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('moved', { status: 302 }))
    const result = await fetchText('https://site.example/feed', { fetchImpl })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ ok: false, status: 302, body: 'moved' })
    expect(result).not.toHaveProperty('error')
  })

  it('sends the validators to a redirect hop on the same origin', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: '/moved/feed' } })
      )
      .mockResolvedValueOnce(stubResponse('<rss/>'))
    await fetchText('https://site.example/feed', {
      fetchImpl,
      ifNoneMatch: '"abc"',
      ifModifiedSince: 'Mon, 30 Nov 2026 10:00:00 GMT'
    })
    expect(fetchImpl.mock.calls[1][0]).toBe('https://site.example/moved/feed')
    expect(fetchImpl.mock.calls[1][1].headers).toMatchObject({
      'If-None-Match': '"abc"',
      'If-Modified-Since': 'Mon, 30 Nov 2026 10:00:00 GMT'
    })
  })

  it('reports a direct connect timeout as timeout', async () => {
    quietWarnings()
    const connectTimeout = Object.assign(new TypeError('fetch failed'), {
      cause: new errors.ConnectTimeoutError('Connect Timeout Error')
    })
    const fetchImpl = vi.fn().mockRejectedValue(connectTimeout)
    const result = await fetchText('https://site.example/', { fetchImpl })
    // Behaviour change 2: was 'network'.
    expect(result).toMatchObject({ ok: false, status: 0, error: { code: 'timeout' } })
  })
})

const NET_CODES: ReadonlySet<string> = new Set<NetCode>([
  'timeout',
  'network',
  'private-network',
  'proxy-config',
  'proxy-unreachable',
  'proxy-auth',
  'too-large'
])

// The shared connection rules, on the real router path (no fetchImpl). fetchText has no caller
// signal, and its name check refuses a private name or literal before any connection.
runConnectionContract((): ConnectionHarness => {
  const warn = quietWarnings()
  return {
    name: 'fetchText',
    callerAbort: false,
    address: (kind) =>
      ({
        public: 'http://feeds.raven.test/',
        privateName: 'http://localhost/',
        privateLiteral: 'http://127.0.0.1/'
      })[kind],
    async request(url, options = {}) {
      const result = await fetchText(url, {
        allowPrivate: options.privateHost !== undefined,
        timeoutMs: 2000
      })
      if (result.ok) return 'ok'
      const code = result.error?.code
      return code !== undefined && NET_CODES.has(code) ? (code as NetCode) : 'refused'
    },
    dispose: () => warn.mockRestore()
  }
}, 'fetchText')

/** ASCII text and raw byte values, joined into one buffer. */
function bytesOf(...parts: (string | number[])[]): Uint8Array {
  const out: number[] = []
  for (const part of parts) {
    if (typeof part === 'string') for (const char of part) out.push(char.charCodeAt(0))
    else out.push(...part)
  }
  return Uint8Array.from(out)
}

const utf8Bytes = (text: string): number[] => [...new TextEncoder().encode(text)]

/** A string as UTF-16 code units, with its BOM. */
function utf16Bytes(text: string, order: 'le' | 'be'): number[] {
  const out = order === 'le' ? [0xff, 0xfe] : [0xfe, 0xff]
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i)
    const pair = [unit & 0xff, unit >> 8]
    out.push(...(order === 'le' ? pair : pair.reverse()))
  }
  return out
}

describe('fetchText on a real connection: character encodings', () => {
  const xml = (encoding: string): string =>
    `<?xml version="1.0" encoding="${encoding}"?><rss><channel><title>`
  // é ü “ ” € in windows-1252, which is also how ISO-8859-1 is read.
  const LATIN = [0xe9, 0xfc, 0x93, 0x94, 0x80]
  const RSS = 'application/rss+xml'

  interface Served {
    name: string
    bytes: Uint8Array
    contentType?: string
    expect?: 'feed' | 'page'
    text: string
  }

  const served: Served[] = [
    {
      name: 'UTF-8 without a BOM',
      bytes: bytesOf('<?xml version="1.0"?><rss>', utf8Bytes('café 日本語')),
      contentType: RSS,
      text: 'café 日本語'
    },
    {
      name: 'UTF-8 with a BOM',
      bytes: bytesOf([0xef, 0xbb, 0xbf], '<?xml version="1.0"?><rss>', utf8Bytes('café')),
      contentType: RSS,
      text: 'café'
    },
    {
      name: 'windows-1252 in the prolog only',
      bytes: bytesOf(xml('windows-1252'), LATIN),
      contentType: RSS,
      text: 'éü“”€'
    },
    {
      name: 'windows-1252 in the header only',
      bytes: bytesOf('<?xml version="1.0"?><rss>', LATIN),
      contentType: `${RSS}; charset=windows-1252`,
      text: 'éü“”€'
    },
    {
      name: 'ISO-8859-1 in the prolog only',
      bytes: bytesOf(xml('ISO-8859-1'), LATIN),
      contentType: RSS,
      text: 'éü“”€'
    },
    {
      name: 'ISO-8859-1 in the header only',
      bytes: bytesOf('<?xml version="1.0"?><rss>', LATIN),
      contentType: `${RSS}; charset=ISO-8859-1`,
      text: 'éü“”€'
    },
    {
      name: 'Shift_JIS in the prolog only',
      bytes: bytesOf(xml('Shift_JIS'), [0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]),
      contentType: RSS,
      text: '日本語'
    },
    {
      name: 'EUC-JP in the prolog only',
      bytes: bytesOf(xml('EUC-JP'), [0xc6, 0xfc, 0xcb, 0xdc, 0xb8, 0xec]),
      contentType: RSS,
      text: '日本語'
    },
    {
      name: 'GBK in the prolog only',
      bytes: bytesOf(xml('GBK'), [0xd6, 0xd0, 0xce, 0xc4]),
      contentType: RSS,
      text: '中文'
    },
    {
      name: 'Big5 in the prolog only',
      bytes: bytesOf(xml('Big5'), [0xa4, 0xa4, 0xa4, 0xe5]),
      contentType: RSS,
      text: '中文'
    },
    {
      name: 'windows-1251 in the prolog only',
      bytes: bytesOf(xml('windows-1251'), [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]),
      contentType: RSS,
      text: 'Привет'
    },
    {
      name: 'KOI8-R in the prolog only',
      bytes: bytesOf(xml('KOI8-R'), [0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4]),
      contentType: RSS,
      text: 'Привет'
    },
    {
      name: 'UTF-16LE with a BOM and no header',
      bytes: bytesOf(utf16Bytes(`${xml('UTF-16')}café 日本語`, 'le')),
      text: 'café 日本語'
    },
    {
      name: 'UTF-16BE with a BOM and no header',
      bytes: bytesOf(utf16Bytes(`${xml('UTF-16')}café 日本語`, 'be')),
      text: 'café 日本語'
    },
    {
      name: 'a UTF-8 BOM under a windows-1252 header',
      bytes: bytesOf([0xef, 0xbb, 0xbf], '<?xml version="1.0"?><rss>', utf8Bytes('café')),
      contentType: `${RSS}; charset=windows-1252`,
      text: 'café'
    },
    {
      name: 'a UTF-16LE BOM under a UTF-8 header',
      bytes: bytesOf(utf16Bytes(`${xml('UTF-16')}café`, 'le')),
      contentType: `${RSS}; charset=utf-8`,
      text: 'café'
    },
    {
      name: 'a bogus header label, then the prolog',
      bytes: bytesOf(xml('windows-1252'), LATIN),
      contentType: `${RSS}; charset=bogus-thing`,
      text: 'éü“”€'
    },
    {
      name: 'a UTF-16 header over UTF-8 bytes with no BOM',
      bytes: bytesOf('<?xml version="1.0"?><rss>', utf8Bytes('café')),
      contentType: `${RSS}; charset=utf-16`,
      text: 'café'
    },
    {
      name: 'mislabelled UTF-8 under an ISO-8859-1 header',
      bytes: bytesOf('<?xml version="1.0"?><rss>', utf8Bytes('café 日本語 “q”')),
      contentType: `${RSS}; charset=ISO-8859-1`,
      text: 'café 日本語 “q”'
    },
    {
      name: 'mislabelled UTF-8 under a windows-1252 prolog',
      bytes: bytesOf(xml('windows-1252'), utf8Bytes('café 日本語 “q”')),
      contentType: RSS,
      text: 'café 日本語 “q”'
    },
    {
      name: 'a header with spaces around =',
      bytes: bytesOf('<?xml version="1.0"?><rss>', LATIN),
      contentType: `${RSS}; charset = ISO-8859-1`,
      text: 'éü“”€'
    },
    {
      name: 'an XML page with an encoding in its prolog',
      bytes: bytesOf(xml('windows-1252'), LATIN),
      contentType: 'application/xml',
      expect: 'page',
      text: 'éü“”€'
    },
    {
      name: 'an HTML homepage with <meta charset>, fetched as a feed',
      bytes: bytesOf(
        '<!doctype html><html><head><meta charset=windows-1252><title>',
        LATIN,
        '</title></head></html>'
      ),
      contentType: 'text/html',
      text: 'éü“”€'
    }
  ]

  let server: ReturnType<typeof createServer>
  let port = 0

  beforeAll(async () => {
    server = createServer((req, res) => {
      const item = served[Number(req.url?.slice(1))]
      if (!item) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, item.contentType ? { 'content-type': item.contentType } : {})
      res.end(item.bytes)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })

  afterAll(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  afterEach(() => {
    useProxyRouter(null)
  })

  it.each(served.map((item, index) => ({ ...item, index })))(
    '$name',
    async ({ index, expect: kind, text }) => {
      const result = await fetchText(`http://127.0.0.1:${port}/${index}`, {
        allowPrivate: true,
        timeoutMs: 3000,
        ...(kind ? { expect: kind } : {})
      })
      expect(result.ok).toBe(true)
      expect(result.body).toContain(text)
      expect(result.body).not.toContain('\ufffd')
      expect(result.body).not.toContain('ï»¿')
      // The decoder drops a BOM: the text starts at the markup.
      expect(result.body.startsWith('<')).toBe(true)
    }
  )
})
