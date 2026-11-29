// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { fetchText, guardedLookup } from './fetch'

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
        error: 'Only web addresses can be fetched.'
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

  it('turns network failures and timeouts into a readable error', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    expect(await fetchText('https://site.example/', { fetchImpl })).toMatchObject({
      ok: false,
      status: 0,
      error: 'fetch failed'
    })
    const slow = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' })
      )
    expect(await fetchText('https://site.example/', { fetchImpl: slow })).toMatchObject({
      ok: false,
      error: 'The site took too long to respond.'
    })
  })

  it('refuses local-network addresses unless the reader typed one', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(stubResponse('<rss/>'))
    expect(await fetchText('http://192.168.1.20/feed', { fetchImpl })).toMatchObject({
      ok: false,
      error: 'Raven only fetches addresses on your local network when you type them yourself.'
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
      error: 'Raven only fetches addresses on your local network when you type them yourself.'
    })
    expect(sneaky).toHaveBeenCalledTimes(1)
  })

  it('gives up after too many redirects', async () => {
    const loop = vi.fn(
      async () =>
        new Response(null, { status: 301, headers: { location: 'https://site.example/a' } })
    )
    expect(await fetchText('https://site.example/a', { fetchImpl: loop })).toMatchObject({
      ok: false,
      error: 'The site redirected too many times.'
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
      error: 'Raven only fetches addresses on your local network when you type them yourself.'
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
