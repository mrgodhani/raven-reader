// @vitest-environment node
import type { LookupAddress } from 'node:dns'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { inspect } from 'node:util'
import { MockAgent, errors } from 'undici'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_RETRY_AFTER_MS,
  SUBSCRIBE_TIMEOUT_MS,
  SYNC_MAX_BODY_BYTES,
  SYNC_TIMEOUT_MS
} from '../../shared/sync/types'
import type { ProxyPrefs } from '../../shared/types'
import { guardedLookup } from '../fetch'
import { runConnectionContract, type ConnectionHarness, type Outcome } from '../net/contract'
import { createProxyRouter, useProxyRouter } from '../proxy/router'
import { closedPort, startHttpProxy, startOrigin, startSocks5 } from '../proxy/testing/servers'
import { basicAuth } from './auth/basic'
import { tokenHeaderAuth } from './auth/tokenHeader'
import type { AuthStrategy } from './auth/types'
import type { SyncRequest } from './protocols/types'
import { defaultTransportFor } from './service'
import {
  SyncHttpError,
  createSyncTransport,
  parseRetryAfter,
  scopedPrivateHost,
  type SyncTransportOptions
} from './transport'

const ORIGIN = 'https://sync.example.test'

// The one public user server a test connects to for real: its lookup never answers, so no DNS
// query leaves the machine and the connect can only be ended by the test's own signal. Every
// other name resolves for real (only localhost is used).
const HANGING_NAME = 'miniflux.example.test'
vi.mock('node:dns', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns')>()
  const lookup = ((host: string, ...rest: unknown[]) => {
    if (host === HANGING_NAME) return
    return (real.lookup as (...args: unknown[]) => void)(host, ...rest)
  }) as typeof real.lookup
  return { ...real, default: { ...real, lookup }, lookup }
})
const USER = 'reader@example.com'
const SECRET = 'hunter2-SECRET-ü-0123456789'
const BASIC = Buffer.from(`${USER}:${SECRET}`, 'utf8').toString('base64')
const AUTH_VALUE = `Basic ${BASIC}`
const NOW = Date.UTC(2026, 11, 5, 12, 0, 0)

const JSON_TYPE = { headers: { 'content-type': 'application/json' } }

const get = (path: string, extra: Partial<SyncRequest> = {}): SyncRequest => ({
  method: 'GET',
  path,
  ...extra
})

/** Everything a caller could read off a thrown value. */
function everything(error: unknown): string {
  const own =
    typeof error === 'object' && error !== null
      ? Object.getOwnPropertyNames(error).map((k) => {
          const v = (error as Record<string, unknown>)[k]
          return typeof v === 'object' ? inspect(v, { depth: 10 }) : String(v)
        })
      : []
  let json: string
  try {
    json = JSON.stringify(error) ?? ''
  } catch {
    json = ''
  }
  return [
    String(error),
    (error as Error | undefined)?.stack ?? '',
    (error as Error | undefined)?.message ?? '',
    inspect(error, { depth: 10, showHidden: true }),
    inspect((error as { cause?: unknown } | undefined)?.cause, { depth: 10 }),
    json,
    ...own
  ].join('\n')
}

function expectNoSecret(error: unknown): void {
  const text = everything(error)
  expect(text).not.toContain(SECRET)
  expect(text).not.toContain(BASIC)
  expect(text).not.toContain(AUTH_VALUE)
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (e) {
    return e
  }
  throw new Error('expected a rejection')
}

function codeOf(error: unknown): unknown {
  expect(error).toBeInstanceOf(SyncHttpError)
  return (error as SyncHttpError).error
}

/** Lower-cased request headers as MockAgent saw them (object or flat array). */
function headersOf(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 2) out[String(raw[i]).toLowerCase()] = String(raw[i + 1])
  } else if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k.toLowerCase()] = String(v)
    }
  }
  return out
}

let agent: MockAgent
beforeEach(() => {
  agent = new MockAgent()
  agent.disableNetConnect()
})
afterEach(async () => {
  vi.useRealTimers()
  await agent.close()
})

const make = (options: Partial<SyncTransportOptions> = {}) =>
  createSyncTransport({
    origin: ORIGIN,
    auth: basicAuth(USER, SECRET),
    dispatcher: agent,
    requireHttps: true,
    now: () => NOW,
    ...options
  })

describe('sync transport: what it refuses before sending', () => {
  it.each([
    ['not a url', 'not-web-address'],
    ['ftp://sync.example.test', 'not-web-address'],
    ['https://user:pw@sync.example.test', 'not-web-address'],
    [`https://${USER.replace('@', '%40')}:${SECRET}@sync.example.test`, 'not-web-address'],
    ['https://sync.example.test/api?x=1', 'not-web-address'],
    ['https://sync.example.test/api#frag', 'not-web-address'],
    ['http://sync.example.test', 'not-web-address'],
    ['https://127.0.0.1', 'private-network'],
    ['https://192.168.1.5:8443', 'private-network'],
    ['https://[::1]', 'private-network'],
    ['https://nas.local', 'private-network']
  ])('refuses the origin %s with %s', async (origin, code) => {
    const e = await caught(make({ origin }).request(get('/api/x')))
    expect(codeOf(e)).toEqual({ code })
    expectNoSecret(e)
  })

  it('allows plain http only when https is not required', async () => {
    agent
      .get('http://sync.example.test')
      .intercept({ path: '/api/x', method: 'GET' })
      .reply(200, {})
    const res = await make({ origin: 'http://sync.example.test', requireHttps: false }).request(
      get('/api/x')
    )
    expect(res.status).toBe(200)
  })

  it('allows a private origin only for the exact host it was scoped to, port kept', async () => {
    let seenPath = ''
    agent
      .get('http://192.168.1.5:8080')
      .intercept({ path: /.*/, method: 'GET' })
      .reply(
        200,
        (opts) => {
          seenPath = opts.path
          return { ok: true }
        },
        JSON_TYPE
      )
    const res = await make({
      origin: 'http://192.168.1.5:8080',
      requireHttps: false,
      allowPrivateHost: '192.168.1.5'
    }).request(get('/api/me'))
    expect(res.body).toEqual({ ok: true })
    expect(seenPath).toBe('/api/me')

    const other = await caught(
      make({
        origin: 'http://192.168.1.6:8080',
        requireHttps: false,
        allowPrivateHost: '192.168.1.5'
      }).request(get('/api/me'))
    )
    expect(codeOf(other)).toEqual({ code: 'private-network' })
  })

  it('refuses a hex IPv4-mapped IPv6 origin unless it is the scoped host', async () => {
    const seen = vi.fn()
    agent
      .get('https://[::ffff:7f00:1]')
      .intercept({ path: /.*/, method: 'GET' })
      .reply(200, () => {
        seen()
        return {}
      })
      .persist()
    const e = await caught(make({ origin: 'https://[::ffff:7f00:1]' }).request(get('/api/x')))
    expect(codeOf(e)).toEqual({ code: 'private-network' })
    expect(seen).not.toHaveBeenCalled()
  })

  it.each(['[::ffff:7f00:1]', '::ffff:7f00:1'])(
    'allows a hex-mapped IPv6 origin scoped as %s',
    async (allowPrivateHost) => {
      agent
        .get('https://[::ffff:7f00:1]')
        .intercept({ path: '/api/me', method: 'GET' })
        .reply(200, { ok: true }, JSON_TYPE)
      const res = await make({ origin: 'https://[::ffff:7f00:1]', allowPrivateHost }).request(
        get('/api/me')
      )
      expect(res.body).toEqual({ ok: true })
    }
  )

  it.each([
    'v2/x',
    '',
    '//evil.test/x',
    '/../x',
    '/a/../../x',
    '/a/./b',
    '/%2e%2e/x',
    '/%2E%2E%2fx',
    '/a/%2e/b',
    '/a\\..\\b',
    '/x?y=1',
    '/x#h',
    'https://evil.test/x',
    '/x y',
    '/x\r\nHost: evil.test',
    '/x\u0000',
    '/%zz'
  ])('refuses the path %j', async (path) => {
    const e = await caught(make().request(get(path)))
    expect(codeOf(e)).toEqual({ code: 'not-web-address' })
  })

  it('refuses a request with both a JSON and a form body', async () => {
    const e = await caught(make().request({ method: 'POST', path: '/x', json: {}, form: {} }))
    expect(codeOf(e)).toEqual({ code: 'check-failed' })
  })
})

describe('sync transport: building the request', () => {
  it('joins paths under a base path in the origin', async () => {
    const paths: string[] = []
    agent
      .get('https://rss.example.test')
      .intercept({ path: /.*/, method: 'GET' })
      .reply(200, (opts) => {
        paths.push(opts.path)
        return 'OK'
      })
      .times(2)
    await make({ origin: 'https://rss.example.test/api/greader.php' }).request(
      get('/rest/v0/token')
    )
    await make({ origin: 'https://rss.example.test/api/greader.php/' }).request(get('/accounts'))
    expect(paths).toEqual(['/api/greader.php/rest/v0/token', '/api/greader.php/accounts'])
  })

  it('sends query arrays as repeated keys', async () => {
    let seen = ''
    agent
      .get(ORIGIN)
      .intercept({ path: /^\/api\/items\.json/, method: 'GET' })
      .reply(200, (opts) => {
        seen = opts.path
        return []
      })
    await make().request(get('/api/items.json', { query: { ids: ['1', '2'], page: '3' } }))
    expect(seen).toBe('/api/items.json?ids=1&ids=2&page=3')
  })

  it('sends a JSON body with its content type, and the credentials from the strategy', async () => {
    let seen: { headers: Record<string, string>; body: string } | undefined
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/marks.json', method: 'DELETE' })
      .reply(
        200,
        (opts) => {
          seen = { headers: headersOf(opts.headers), body: String(opts.body) }
          return [1, 2]
        },
        JSON_TYPE
      )
    const res = await make().request({
      method: 'DELETE',
      path: '/api/marks.json',
      json: { marks: [1, 2] }
    })
    expect(res.body).toEqual([1, 2])
    expect(seen?.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(seen?.headers.authorization).toBe(AUTH_VALUE)
    expect(JSON.parse(seen?.body ?? '')).toEqual({ marks: [1, 2] })
  })

  it('sends a form body with repeated keys', async () => {
    let seen: { headers: Record<string, string>; body: string } | undefined
    agent
      .get(ORIGIN)
      .intercept({ path: '/edit-tag', method: 'POST' })
      .reply(200, (opts) => {
        seen = { headers: headersOf(opts.headers), body: String(opts.body) }
        return 'OK'
      })
    await make().request({ method: 'POST', path: '/edit-tag', form: { i: ['a', 'b c'], T: 'x&y' } })
    expect(seen?.headers['content-type']).toBe('application/x-www-form-urlencoded')
    expect(seen?.body).toBe('i=a&i=b+c&T=x%26y')
  })

  it('keeps adapter headers but never lets them set the host, length or credentials', async () => {
    let seen: Record<string, string> = {}
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .reply(200, (opts) => {
        seen = headersOf(opts.headers)
        return {}
      })
    await make({ auth: tokenHeaderAuth('X-Auth-Token', SECRET) }).request(
      get('/x', {
        headers: {
          'If-None-Match': '"abc"',
          Host: 'evil.test',
          'X-Auth-Token': 'adapter-made-this-up',
          'Content-Length': '99'
        }
      })
    )
    expect(seen['if-none-match']).toBe('"abc"')
    expect(seen.host).not.toBe('evil.test')
    expect(seen['x-auth-token']).toBe(SECRET)
    expect(seen['content-length']).not.toBe('99')
  })
})

describe('sync transport: reading the response', () => {
  it('parses JSON, exposes lower-cased headers', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/j', method: 'GET' })
      .reply(200, { a: 1 }, { headers: { 'Content-Type': 'application/json', ETag: '"v1"' } })
    const res = await make().request(get('/j'))
    expect(res).toEqual({
      status: 200,
      headers: expect.objectContaining({ etag: '"v1"', 'content-type': 'application/json' }),
      body: { a: 1 },
      notModified: false
    })
  })

  it('keeps integers beyond 2^53 exact, as their digits; other numbers stay numbers', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/j', method: 'GET' })
      .reply(
        200,
        '[{"id":18446744073709551615,"source_id":9007199254740993,"n":42,"x":1.5,"big":1e300,"neg":-9007199254740993}]',
        { headers: { 'content-type': 'application/json' } }
      )
    expect((await make().request(get('/j'))).body).toEqual([
      {
        id: '18446744073709551615',
        source_id: '9007199254740993',
        n: 42,
        x: 1.5,
        big: 1e300,
        neg: '-9007199254740993'
      }
    ])
  })

  it('parses +json types too', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/j', method: 'GET' })
      .reply(200, '{"b":2}', { headers: { 'content-type': 'application/vnd.api+json' } })
    expect((await make().request(get('/j'))).body).toEqual({ b: 2 })
  })

  it('returns text for other types and null for an empty body', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/t', method: 'GET' })
      .reply(200, 'SID=x\nAuth=y', { headers: { 'content-type': 'text/plain; charset=utf-8' } })
    agent.get(ORIGIN).intercept({ path: '/e', method: 'POST' }).reply(204, '')
    expect((await make().request(get('/t'))).body).toBe('SID=x\nAuth=y')
    const empty = await make().request({ method: 'POST', path: '/e' })
    expect(empty).toMatchObject({ status: 204, body: null, notModified: false })
  })

  it('returns a 304 as notModified, not an error', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/s', method: 'GET' })
      .reply(304, '', { headers: { etag: '"v1"' } })
    const res = await make().request(get('/s', { headers: { 'if-none-match': '"v1"' } }))
    expect(res).toEqual({ status: 304, headers: { etag: '"v1"' }, body: null, notModified: true })
  })

  it('maps a 2xx JSON body that does not parse to sync-bad-response', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/j', method: 'GET' })
      .reply(200, '{nope', { headers: { 'content-type': 'application/json' } })
    expect(codeOf(await caught(make().request(get('/j'))))).toEqual({ code: 'sync-bad-response' })
  })
})

describe('sync transport: status mapping', () => {
  /** A strategy that counts renewals and changes its header after one. */
  function renewing(renews: boolean): AuthStrategy & { renewals: number; applied: string[] } {
    let token = 'first-SECRET-token'
    const s = {
      renewals: 0,
      applied: [] as string[],
      apply(headers: Record<string, string>) {
        s.applied.push(token)
        headers.authorization = `Session token=${token}`
      },
      async onUnauthorized() {
        s.renewals++
        if (renews) token = 'second-SECRET-token'
        return renews
      }
    }
    return s
  }

  it.each([401, 403])('%i → sync-auth after asking the strategy once', async (status) => {
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(status, 'no')
    const auth = renewing(false)
    const e = await caught(make({ auth }).request(get('/x')))
    expect(codeOf(e)).toEqual({ code: 'sync-auth' })
    expect(auth.renewals).toBe(1)
    expect(auth.applied).toHaveLength(1)
  })

  it('retries once with the renewed credentials when the strategy renews', async () => {
    const seen: string[] = []
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .reply(401, (opts) => {
        seen.push(headersOf(opts.headers).authorization)
        return 'no'
      })
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .reply(
        200,
        (opts) => {
          seen.push(headersOf(opts.headers).authorization)
          return { ok: 1 }
        },
        JSON_TYPE
      )
    const auth = renewing(true)
    const res = await make({ auth }).request(get('/x'))
    expect(res.body).toEqual({ ok: 1 })
    expect(auth.renewals).toBe(1)
    expect(seen).toEqual(['Session token=first-SECRET-token', 'Session token=second-SECRET-token'])
  })

  it('renews at most once: a second 401 is sync-auth', async () => {
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(401, 'no').times(2)
    const auth = renewing(true)
    const e = await caught(make({ auth }).request(get('/x')))
    expect(codeOf(e)).toEqual({ code: 'sync-auth' })
    expect(auth.renewals).toBe(1)
    expect(everything(e)).not.toContain('SECRET-token')
  })

  it('maps a strategy that throws while renewing to sync-auth, with nothing of its error', async () => {
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(401, 'no')
    const auth: AuthStrategy = {
      apply: (h) => {
        h.authorization = AUTH_VALUE
      },
      onUnauthorized: async () => {
        throw new Error(`login failed for ${SECRET}`)
      }
    }
    const e = await caught(make({ auth }).request(get('/x')))
    expect(codeOf(e)).toEqual({ code: 'sync-auth' })
    expectNoSecret(e)
  })

  it('429 → sync-rate-limit with Retry-After in seconds', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .reply(429, '', { headers: { 'retry-after': '120' } })
    const e = (await caught(make().request(get('/x')))) as SyncHttpError
    expect(codeOf(e)).toEqual({ code: 'sync-rate-limit' })
    expect(e.retryAfterMs).toBe(120_000)
  })

  it('429 with an HTTP-date Retry-After is measured from the injected clock', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .reply(429, '', { headers: { 'retry-after': new Date(NOW + 90_000).toUTCString() } })
    const e = (await caught(make().request(get('/x')))) as SyncHttpError
    expect(e.retryAfterMs).toBe(90_000)
  })

  it('429 without a usable Retry-After waits the default', async () => {
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(429, '')
    agent
      .get(ORIGIN)
      .intercept({ path: '/y', method: 'GET' })
      .reply(429, '', { headers: { 'retry-after': 'soon' } })
    const a = (await caught(make().request(get('/x')))) as SyncHttpError
    const b = (await caught(make().request(get('/y')))) as SyncHttpError
    expect(a.retryAfterMs).toBe(DEFAULT_RETRY_AFTER_MS)
    expect(b.retryAfterMs).toBe(DEFAULT_RETRY_AFTER_MS)
  })

  it('503 → sync-server, with the Retry-After wait (spec 21)', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .reply(503, '', { headers: { 'retry-after': '30' } })
    const e = (await caught(make().request(get('/x')))) as SyncHttpError
    expect(codeOf(e)).toEqual({ code: 'sync-server' })
    expect(e.retryAfterMs).toBe(30_000)
  })

  it.each([500, 502, 504])('%i → sync-server with no wait', async (status) => {
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(status, '<html>oops</html>')
    const e = (await caught(make().request(get('/x')))) as SyncHttpError
    expect(codeOf(e)).toEqual({ code: 'sync-server' })
    expect(e.retryAfterMs).toBeUndefined()
  })

  it.each([400, 404, 410, 415])('%i → http with the status', async (status) => {
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(status, '{}')
    expect(codeOf(await caught(make().request(get('/x'))))).toEqual({ code: 'http', status })
  })

  it.each([301, 302, 307, 308])('never follows a redirect: %i is an error', async (status) => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .reply(status, '', { headers: { location: 'https://evil.test/steal' } })
    // Nothing is set up for evil.test: following the redirect would fail as a network error.
    const e = await caught(make().request(get('/x')))
    expect(codeOf(e)).toEqual({ code: 'http', status })
    expectNoSecret(e)
  })
})

describe('sync transport: statuses an adapter asks for', () => {
  const strategy = () => {
    const s = {
      renewals: 0,
      apply(headers: Record<string, string>) {
        headers.authorization = AUTH_VALUE
      },
      async onUnauthorized() {
        s.renewals++
        return true
      }
    }
    return s
  }
  const remove = (answers: SyncRequest['answers']): SyncRequest => ({
    method: 'DELETE',
    path: '/x',
    answers
  })

  it.each([400, 404, 409, 422, 429, 500, 503])(
    'gives back a listed %i with its body',
    async (status) => {
      agent
        .get(ORIGIN)
        .intercept({ path: '/x', method: 'DELETE' })
        .reply(status, { error: 'why' }, JSON_TYPE)
      const res = await make().request(remove([status]))
      expect(res).toMatchObject({ status, body: { error: 'why' }, notModified: false })
    }
  )

  it('a listed 403 neither signs out nor renews the session', async () => {
    agent.get(ORIGIN).intercept({ path: '/x', method: 'DELETE' }).reply(403, 'not yours')
    const auth = strategy()
    const res = await make({ auth }).request(remove([403]))
    expect(res).toMatchObject({ status: 403, body: 'not yours' })
    expect(auth.renewals).toBe(0)
  })

  it('a 403 that is not listed is still a sign-in failure', async () => {
    agent.get(ORIGIN).intercept({ path: '/x', method: 'DELETE' }).reply(403, 'no').times(2)
    const auth = strategy()
    expect(codeOf(await caught(make({ auth }).request(remove([404]))))).toEqual({
      code: 'sync-auth'
    })
    expect(auth.renewals).toBe(1)
  })

  it('401 can’t be listed: the request is refused before it is sent', async () => {
    expect(codeOf(await caught(make().request(remove([401]))))).toEqual({ code: 'check-failed' })
  })

  it('a listed redirect comes back with its headers and is not followed', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'POST' })
      .reply(302, '', { headers: { location: `${ORIGIN}/elsewhere` } })
    const res = await make().request({ method: 'POST', path: '/x', json: {}, answers: [302] })
    expect(res).toMatchObject({
      status: 302,
      body: null,
      headers: { location: `${ORIGIN}/elsewhere` }
    })
    // Following it would ask for /elsewhere, which nothing here answers.
    expect(agent.pendingInterceptors()).toEqual([])
  })

  it('a redirect that is not listed is still an error', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'DELETE' })
      .reply(302, '', { headers: { location: `${ORIGIN}/elsewhere` } })
    expect(codeOf(await caught(make().request(remove([404]))))).toEqual({
      code: 'http',
      status: 302
    })
  })

  it('a listed answer keeps its status when its JSON can’t be read', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'DELETE' })
      .reply(500, '<h1>Oops</h1>', JSON_TYPE)
    expect(await make().request(remove([500]))).toMatchObject({ status: 500, body: null })
  })

  it('caps the body of a listed answer', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'DELETE' })
      .reply(500, 'x', { headers: { 'content-length': String(SYNC_MAX_BODY_BYTES + 1) } })
    expect(codeOf(await caught(make().request(remove([500]))))).toEqual({ code: 'too-large' })
  })
})

describe('sync transport: failures and limits', () => {
  it('maps a connection failure to network, with nothing of the underlying error', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .replyWithError(new Error(`connect refused, ${AUTH_VALUE}`))
    const e = await caught(make().request(get('/x')))
    expect(codeOf(e)).toEqual({ code: 'network' })
    expect((e as Error).cause).toBeUndefined()
    expectNoSecret(e)
  })

  it('maps a refused local-network address from the DNS guard to private-network', async () => {
    const refused: NodeJS.ErrnoException = new Error('Refused a local-network address')
    refused.code = 'RAVEN_PRIVATE'
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).replyWithError(refused)
    expect(codeOf(await caught(make().request(get('/x'))))).toEqual({ code: 'private-network' })
  })

  it(`times out after ${SYNC_TIMEOUT_MS} ms`, async () => {
    vi.useFakeTimers()
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .reply(200, {})
      .delay(SYNC_TIMEOUT_MS + 5_000)
    const result = caught(make().request(get('/x')))
    await vi.advanceTimersByTimeAsync(SYNC_TIMEOUT_MS + 1)
    const e = await result
    expect(codeOf(e)).toEqual({ code: 'timeout' })
    expectNoSecret(e)
  })

  it('gives one request a longer limit when it asks for one', async () => {
    vi.useFakeTimers()
    const slow = (delay: number): void => {
      agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(200, {}).delay(delay)
    }
    slow(SYNC_TIMEOUT_MS + 5_000)
    const kept = make().request(get('/x', { timeoutMs: SUBSCRIBE_TIMEOUT_MS }))
    await vi.advanceTimersByTimeAsync(SYNC_TIMEOUT_MS + 5_001)
    expect((await kept).status).toBe(200)

    slow(SUBSCRIBE_TIMEOUT_MS + 5_000)
    const lost = caught(make().request(get('/x', { timeoutMs: SUBSCRIBE_TIMEOUT_MS })))
    await vi.advanceTimersByTimeAsync(SUBSCRIBE_TIMEOUT_MS + 1)
    expect(codeOf(await lost)).toEqual({ code: 'timeout' })
  })

  it('honours the caller’s abort signal, mid-request and before it starts', async () => {
    vi.useFakeTimers()
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(200, {}).delay(5_000)
    const controller = new AbortController()
    const result = caught(make({ signal: controller.signal }).request(get('/x')))
    await vi.advanceTimersByTimeAsync(100)
    controller.abort()
    const e = await result
    expect((e as Error).name).toBe('AbortError')
    expectNoSecret(e)

    const already = await caught(make({ signal: AbortSignal.abort() }).request(get('/never-sent')))
    expect((already as Error).name).toBe('AbortError')
  })

  it('cuts a body over SYNC_MAX_BODY_BYTES with too-large', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/big', method: 'GET' })
      .reply(200, Buffer.alloc(SYNC_MAX_BODY_BYTES + 1, 97), {
        headers: { 'content-type': 'text/plain' }
      })
    const e = await caught(make().request(get('/big')))
    expect(codeOf(e)).toEqual({ code: 'too-large' })
    expectNoSecret(e)
  })

  it('refuses a declared Content-Length over the cap without reading it', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/big', method: 'GET' })
      .reply(200, 'x', { headers: { 'content-length': String(SYNC_MAX_BODY_BYTES + 1) } })
    expect(codeOf(await caught(make().request(get('/big'))))).toEqual({ code: 'too-large' })
  })

  it('accepts a body of exactly the cap', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/edge', method: 'GET' })
      .reply(200, Buffer.alloc(SYNC_MAX_BODY_BYTES, 97), {
        headers: { 'content-type': 'text/plain' }
      })
    const res = await make().request(get('/edge'))
    expect((res.body as string).length).toBe(SYNC_MAX_BODY_BYTES)
  })
})

describe('sync transport: whether a failed request reached the service', () => {
  const isUnsent = async (promise: Promise<unknown>): Promise<boolean> => {
    const error = await caught(promise)
    expect(error).toBeInstanceOf(SyncHttpError)
    return (error as SyncHttpError).unsent
  }
  /** A real server that takes a request and then does `answer` with its socket. */
  async function silentServer(answer: (socket: Socket) => void) {
    const server = createServer((socket) => {
      socket.on('error', () => {})
      socket.once('data', () => answer(socket))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const http = make({
      origin: `http://127.0.0.1:${port}`,
      requireHttps: false,
      allowPrivateHost: '127.0.0.1',
      dispatcher: undefined
    })
    return { http, close: () => server.close() }
  }

  it('says so when no connection was made', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'POST' })
      .replyWithError(Object.assign(new Error('no route'), { code: 'ENETUNREACH' }))
    expect(await isUnsent(make().request({ method: 'POST', path: '/x', json: {} }))).toBe(true)

    const port = await closedPort()
    const refused = make({
      origin: `http://127.0.0.1:${port}`,
      requireHttps: false,
      allowPrivateHost: '127.0.0.1',
      dispatcher: undefined
    })
    expect(await isUnsent(refused.request(get('/x')))).toBe(true)
  })

  it('doesn’t when the connection drops or goes quiet after the request went out', async () => {
    const dropping = await silentServer((socket) => socket.destroy())
    expect(await isUnsent(dropping.http.request({ method: 'POST', path: '/x', json: {} }))).toBe(
      false
    )
    dropping.close()
    const open: Socket[] = []
    const quiet = await silentServer((socket) => open.push(socket))
    const slow = quiet.http.request({ method: 'POST', path: '/x', json: {}, timeoutMs: 100 })
    expect(await isUnsent(slow)).toBe(false)
    open.forEach((socket) => socket.destroy())
    quiet.close()
  })

  it('doesn’t when the service answered, whatever it said', async () => {
    for (const status of [403, 404, 429, 500]) {
      agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(status, '')
      expect(await isUnsent(make().request(get('/x'))), String(status)).toBe(false)
    }
  })

  it('says so when signing in failed first, or again after a refusal', async () => {
    const offline = new SyncHttpError({ code: 'network' })
    const auth = (at: 'apply' | 'renew'): AuthStrategy => ({
      apply: () => {
        if (at === 'apply') throw offline
      },
      onUnauthorized: async () => {
        throw offline
      }
    })
    expect(await isUnsent(make({ auth: auth('apply') }).request(get('/x')))).toBe(true)
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(401, '')
    expect(await isUnsent(make({ auth: auth('renew') }).request(get('/x')))).toBe(true)
  })
})

describe('sync transport: no secret on any error path', () => {
  const paths: Array<[string, (a: MockAgent) => void, Partial<SyncTransportOptions>?]> = [
    ['401', (a) => a.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(401, SECRET)],
    ['403', (a) => a.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(403, AUTH_VALUE)],
    [
      '429',
      (a) =>
        a
          .get(ORIGIN)
          .intercept({ path: '/x', method: 'GET' })
          .reply(429, SECRET, { headers: { 'retry-after': '5' } })
    ],
    ['500', (a) => a.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(500, AUTH_VALUE)],
    ['503', (a) => a.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(503, SECRET)],
    ['404', (a) => a.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(404, SECRET)],
    [
      'redirect',
      (a) =>
        a
          .get(ORIGIN)
          .intercept({ path: '/x', method: 'GET' })
          .reply(302, '', { headers: { location: `https://evil.test/?a=${BASIC}` } })
    ],
    [
      'network',
      (a) =>
        a
          .get(ORIGIN)
          .intercept({ path: '/x', method: 'GET' })
          .replyWithError(new Error(`${AUTH_VALUE} ${SECRET}`))
    ],
    [
      'bad JSON',
      (a) =>
        a
          .get(ORIGIN)
          .intercept({ path: '/x', method: 'GET' })
          .reply(200, `{${SECRET}`, { headers: { 'content-type': 'application/json' } })
    ],
    [
      'oversize',
      (a) =>
        a
          .get(ORIGIN)
          .intercept({ path: '/x', method: 'GET' })
          .reply(200, SECRET, { headers: { 'content-length': String(SYNC_MAX_BODY_BYTES + 1) } })
    ],
    ['bad origin', () => {}, { origin: `https://u:${SECRET}@sync.example.test` }],
    ['http origin', () => {}, { origin: 'http://sync.example.test' }],
    ['unmatched host (net connect disabled)', () => {}, { origin: 'https://other.example.test' }]
  ]

  it.each(paths)('%s', async (_name, setup, options) => {
    setup(agent)
    for (const auth of [basicAuth(USER, SECRET), tokenHeaderAuth('X-Auth-Token', SECRET)]) {
      const e = await caught(make({ auth, ...options }).request(get('/x')))
      expect(e).toBeInstanceOf(SyncHttpError)
      expectNoSecret(e)
      // Set up the same answer again for the second strategy.
      setup(agent)
    }
  })

  it('never logs', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {})
    )
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(401, '')
    agent.get(ORIGIN).intercept({ path: '/y', method: 'GET' }).replyWithError(new Error('x'))
    await caught(make().request(get('/x')))
    await caught(make().request(get('/y')))
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled()
      spy.mockRestore()
    }
  })

  it('a transport reveals nothing when printed', () => {
    const t = make()
    const text = [String(t), JSON.stringify(t), inspect(t, { depth: 10, showHidden: true })].join()
    expect(text).not.toContain(SECRET)
    expect(text).not.toContain(BASIC)
  })
})

describe('retry-after and the private-host policy', () => {
  it('parses Retry-After', () => {
    expect(parseRetryAfter('0', NOW)).toBe(0)
    expect(parseRetryAfter('17', NOW)).toBe(17_000)
    expect(parseRetryAfter(new Date(NOW + 60_000).toUTCString(), NOW)).toBe(60_000)
    expect(parseRetryAfter(new Date(NOW - 60_000).toUTCString(), NOW)).toBe(0)
    expect(parseRetryAfter(undefined, NOW)).toBe(DEFAULT_RETRY_AFTER_MS)
    expect(parseRetryAfter('', NOW)).toBe(DEFAULT_RETRY_AFTER_MS)
    expect(parseRetryAfter('-5', NOW)).toBe(DEFAULT_RETRY_AFTER_MS)
    expect(parseRetryAfter('1.5', NOW)).toBe(DEFAULT_RETRY_AFTER_MS)
    expect(parseRetryAfter('later', NOW)).toBe(DEFAULT_RETRY_AFTER_MS)
  })

  it('caps an absurd Retry-After at one day', () => {
    expect(parseRetryAfter('999999999999', NOW)).toBe(24 * 60 * 60_000)
  })

  it('scopes private access to the origin’s own host, and only when named', () => {
    expect(scopedPrivateHost('http://192.168.1.5:8080', '192.168.1.5')).toBe('192.168.1.5')
    expect(scopedPrivateHost('https://NAS.local/api', 'nas.local')).toBe('nas.local')
    expect(scopedPrivateHost('http://192.168.1.5:8080', '192.168.1.6')).toBeNull()
    expect(scopedPrivateHost('http://192.168.1.5:8080', undefined)).toBeNull()
    expect(scopedPrivateHost('http://192.168.1.5:8080', null)).toBeNull()
    expect(scopedPrivateHost('not a url', 'x')).toBeNull()
  })

  it('the connect-time guard refuses private addresses except for the scoped host', async () => {
    const resolveTo =
      (address: string) =>
      (
        _h: string,
        _o: { all: true },
        cb: (err: NodeJS.ErrnoException | null, a: LookupAddress[]) => void
      ) =>
        cb(null, [{ address, family: 4 }])
    const look = (allowed: string | null, host: string, address: string) =>
      new Promise<NodeJS.ErrnoException | null>((resolve) =>
        guardedLookup(allowed, resolveTo(address))(host, { all: true }, (err) => resolve(err))
      )
    const allowed = scopedPrivateHost('https://rss.example.test', 'rss.example.test')
    expect(await look(allowed, 'rss.example.test', '10.0.0.2')).toBeNull()
    expect((await look(allowed, 'other.example.test', '10.0.0.2'))?.code).toBe('RAVEN_PRIVATE')
    const none = scopedPrivateHost('https://rss.example.test', null)
    expect((await look(none, 'rss.example.test', '10.0.0.2'))?.code).toBe('RAVEN_PRIVATE')
    expect(await look(none, 'rss.example.test', '93.184.216.34')).toBeNull()
  })
})

describe('sync transport through a proxy', () => {
  const cleanup: (() => Promise<void>)[] = []
  afterEach(async () => {
    useProxyRouter(null)
    for (const c of cleanup.splice(0)) await c()
  })
  const track = <T extends { close(): Promise<void> }>(s: T): T => {
    cleanup.push(s.close)
    return s
  }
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
  // No test dispatcher: the transport asks the router, as it does in the app.
  const viaRouter = (port: number) =>
    make({ origin: `http://sync.example.test:${port}`, requireHttps: false, dispatcher: undefined })

  it('reaches the service through an HTTP proxy and a SOCKS5 proxy', async () => {
    const origin = track(await startOrigin('{"ok":true}'))
    const http = track(await startHttpProxy(origin.port))
    const socks = track(await startSocks5(origin.port))
    install(prefs({ port: http.port }))
    expect((await viaRouter(origin.port).request(get('/api/me'))).status).toBe(200)
    install(prefs({ protocol: 'socks5', port: socks.port }))
    expect((await viaRouter(origin.port).request(get('/api/me'))).status).toBe(200)
    expect(http.seen.connects).toHaveLength(1)
    expect(socks.seen.targets).toEqual([`sync.example.test:${origin.port}`])
  })

  it('gives proxy-unreachable and proxy-auth, and the service sees nothing', async () => {
    const origin = track(await startOrigin())
    install(prefs({ port: await closedPort() }))
    expect(codeOf(await caught(viaRouter(origin.port).request(get('/api/me'))))).toEqual({
      code: 'proxy-unreachable'
    })
    const proxy = track(await startHttpProxy(origin.port, { username: 'u', password: 'right' }))
    install(prefs({ port: proxy.port, username: 'u', hasPassword: true }), 'wrong')
    const refused = await caught(viaRouter(origin.port).request(get('/api/me')))
    expect(codeOf(refused)).toEqual({ code: 'proxy-auth' })
    expectNoSecret(refused)
    expect(origin.seen.requests).toBe(0)
  })

  it('gives proxy-config for an unusable manual proxy', async () => {
    install(prefs({ host: '' }))
    expect(codeOf(await caught(viaRouter(9).request(get('/api/me'))))).toEqual({
      code: 'proxy-config'
    })
  })

  it('never asks the router about the account’s own private server, even a non-loopback one', async () => {
    const router = createProxyRouter({
      getPassword: async () => undefined,
      resolveSystem: async () => 'DIRECT'
    })
    router.setPrefs(prefs({ port: 9, bypass: '' }))
    const choose = vi.spyOn(router, 'choose')
    useProxyRouter(router)
    cleanup.push(() => router.close())
    // The address may be unroutable (CI), so stop the request ourselves; the router is asked,
    // or not, before any connection is tried.
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 100)
    await caught(
      make({
        origin: 'http://192.168.1.5:9',
        requireHttps: false,
        allowPrivateHost: '192.168.1.5',
        dispatcher: undefined,
        signal: stop.signal
      }).request(get('/api/me'))
    )
    expect(choose).not.toHaveBeenCalled()
  })

  it('connects directly to the account’s own private server', async () => {
    const origin = track(await startOrigin('{}'))
    const proxy = track(await startHttpProxy(origin.port))
    install(prefs({ port: proxy.port, bypass: '' }))
    const res = await make({
      origin: `http://127.0.0.1:${origin.port}`,
      requireHttps: false,
      allowPrivateHost: '127.0.0.1',
      dispatcher: undefined
    }).request(get('/api/me'))
    expect(res.status).toBe(200)
    expect(proxy.seen.connects).toEqual([])
  })
})

describe('an unread error body on a real connection', () => {
  // undici emits an AbortError on a destroyed, unread body; with no listener that is an uncaught
  // exception in the main process. MockAgent does not reproduce it, so this uses a real server.
  it.each([401, 404, 500])(
    '%i is a coded error and raises no uncaught exception',
    async (status) => {
      const { createServer } = await import('node:http')
      const server = createServer((_req, res) => {
        res.statusCode = status
        res.setHeader('content-type', 'text/plain')
        res.end('nope')
      })
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const port = (server.address() as { port: number }).port
      const uncaught: unknown[] = []
      const onUncaught = (e: unknown): number => uncaught.push(e)
      process.on('uncaughtException', onUncaught)
      try {
        const http = createSyncTransport({
          origin: `http://127.0.0.1:${port}`,
          requireHttps: false,
          allowPrivateHost: '127.0.0.1',
          auth: { apply: () => undefined, onUnauthorized: () => Promise.resolve(false) }
        })
        await expect(http.request(get('/api/me'))).rejects.toBeInstanceOf(SyncHttpError)
        await new Promise((r) => setTimeout(r, 50))
        expect(uncaught).toEqual([])
      } finally {
        process.off('uncaughtException', onUncaught)
        server.closeAllConnections()
        server.close()
      }
    }
  )
})

describe('sync transport: strategies that sign in and write tokens', () => {
  const WRITE_TOKEN = 'write-SECRET-token-ZZZZ'

  /** A strategy that adds a write token to forms, renewing it with the session. */
  function tokenStrategy(): AuthStrategy & { renewals: number } {
    let generation = 1
    const strategy = {
      renewals: 0,
      apply(headers: Record<string, string>): void {
        headers.authorization = `Session token=session-${generation}-SECRET`
      },
      async writeFields(): Promise<Record<string, string>> {
        return { T: `${WRITE_TOKEN}-${generation}` }
      },
      async onUnauthorized(): Promise<boolean> {
        strategy.renewals++
        generation++
        return true
      }
    }
    return strategy
  }

  it('merges the write token into a form for a writeToken request, over the adapter’s own field', async () => {
    let body: string | undefined
    agent
      .get(ORIGIN)
      .intercept({ path: '/edit-tag', method: 'POST' })
      .reply(200, (opts) => {
        body = String(opts.body)
        return 'OK'
      })
    await make({ auth: tokenStrategy() }).request({
      method: 'POST',
      path: '/edit-tag',
      form: { i: ['1', '2'], T: 'adapter-guess' },
      writeToken: true
    })
    expect(new URLSearchParams(body).getAll('i')).toEqual(['1', '2'])
    expect(new URLSearchParams(body).getAll('T')).toEqual([`${WRITE_TOKEN}-1`])
  })

  it('adds no write token to a request that does not ask for one', async () => {
    let body: string | undefined
    agent
      .get(ORIGIN)
      .intercept({ path: '/read', method: 'POST' })
      .reply(200, (opts) => {
        body = String(opts.body)
        return 'OK'
      })
    await make({ auth: tokenStrategy() }).request({
      method: 'POST',
      path: '/read',
      form: { i: '1' }
    })
    expect(body).toBe('i=1')
  })

  it('sends a fresh token after renewing on 401', async () => {
    const tokens: string[] = []
    agent
      .get(ORIGIN)
      .intercept({ path: '/edit-tag', method: 'POST' })
      .reply(401, (opts) => {
        tokens.push(new URLSearchParams(String(opts.body)).get('T') ?? '')
        return 'Unauthorized!'
      })
    agent
      .get(ORIGIN)
      .intercept({ path: '/edit-tag', method: 'POST' })
      .reply(200, (opts) => {
        tokens.push(new URLSearchParams(String(opts.body)).get('T') ?? '')
        return 'OK'
      })
    const auth = tokenStrategy()
    await make({ auth }).request({ method: 'POST', path: '/edit-tag', form: {}, writeToken: true })
    expect(auth.renewals).toBe(1)
    expect(tokens).toEqual([`${WRITE_TOKEN}-1`, `${WRITE_TOKEN}-2`])
  })

  it('refuses writeToken with a JSON body, and a strategy without write fields', async () => {
    const json = await caught(
      make({ auth: tokenStrategy() }).request({
        method: 'POST',
        path: '/x',
        json: {},
        writeToken: true
      })
    )
    expect(codeOf(json)).toEqual({ code: 'check-failed' })
    const none = await caught(
      make().request({ method: 'POST', path: '/x', form: {}, writeToken: true })
    )
    expect(codeOf(none)).toEqual({ code: 'sync-auth' })
  })

  it('a write-field failure is sync-auth with nothing of its error', async () => {
    const auth: AuthStrategy = {
      apply: () => {},
      writeFields: async () => {
        throw new Error(`boom ${SECRET}`)
      },
      onUnauthorized: async () => false
    }
    const error = await caught(
      make({ auth }).request({ method: 'POST', path: '/x', form: {}, writeToken: true })
    )
    expect(codeOf(error)).toEqual({ code: 'sync-auth' })
    expectNoSecret(error)
  })

  it('gives a strategy factory an unauthenticated send under the same origin and base path', async () => {
    const seen: Array<{ path: string; authorization?: string; body: string }> = []
    const base = `${ORIGIN}/api/greader.php`
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/greader.php/accounts/login', method: 'POST' })
      .reply(200, (opts) => {
        const h = headersOf(opts.headers)
        seen.push({ path: opts.path, authorization: h.authorization, body: String(opts.body) })
        return 'SID=x\nAuth=session-SECRET\n'
      })
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/greader.php/rest/v0/user', method: 'GET' })
      .reply(
        200,
        (opts) => {
          seen.push({
            path: opts.path,
            authorization: headersOf(opts.headers).authorization,
            body: ''
          })
          return { userId: '1' }
        },
        JSON_TYPE
      )
    let session = ''
    const http = make({
      origin: base,
      auth: (send) => ({
        async apply(headers) {
          if (!session) {
            const res = await send({
              method: 'POST',
              path: '/accounts/login',
              form: { Email: USER, Passwd: SECRET }
            })
            session = /Auth=(.*)/.exec(String(res.body))?.[1] ?? ''
          }
          headers.authorization = `Session token=${session}`
        },
        onUnauthorized: async () => false
      })
    })
    const res = await http.request(get('/rest/v0/user'))
    expect(res.body).toEqual({ userId: '1' })
    expect(seen[0].authorization).toBeUndefined()
    expect(seen[0].body).toContain('Email=')
    expect(seen[1].authorization).toBe('Session token=session-SECRET')
  })

  it('the unauthenticated send maps a 401 to sync-auth and keeps every rule', async () => {
    agent.get(ORIGIN).intercept({ path: '/accounts/login', method: 'POST' }).reply(401, 'no')
    let thrown: unknown
    const http = make({
      auth: (send) => ({
        async apply() {
          try {
            await send({ method: 'POST', path: '/accounts/login', form: { Passwd: SECRET } })
          } catch (e) {
            thrown = e
            throw e
          }
        },
        onUnauthorized: async () => false
      })
    })
    const error = await caught(http.request(get('/x')))
    expect(codeOf(error)).toEqual({ code: 'sync-auth' })
    expect(codeOf(thrown)).toEqual({ code: 'sync-auth' })
    expectNoSecret(error)
    let escaped: unknown
    const leaving = make({
      auth: (send) => ({
        async apply() {
          try {
            await send({ method: 'GET', path: '//elsewhere.test/x' })
          } catch (e) {
            escaped = e
          }
        },
        onUnauthorized: async () => false
      })
    })
    agent.get(ORIGIN).intercept({ path: '/y', method: 'GET' }).reply(200, 'ok')
    await leaving.request(get('/y'))
    expect(codeOf(escaped)).toEqual({ code: 'not-web-address' })
  })
})

describe('characterisation: sync transport', () => {
  afterEach(() => {
    useProxyRouter(null)
  })

  it('connects directly to a public user server and never asks the router', async () => {
    const router = createProxyRouter({
      getPassword: async () => undefined,
      resolveSystem: async () => 'DIRECT'
    })
    router.setPrefs({
      mode: 'manual',
      protocol: 'http',
      host: '127.0.0.1',
      port: 9,
      username: '',
      hasPassword: false,
      bypass: ''
    })
    const choose = vi.spyOn(router, 'choose')
    useProxyRouter(router)
    try {
      // Frozen by spec contract 22; a delta spec will route public servers through the proxy.
      // Built the way production builds it: the user's host is scoped, so it is always direct.
      const stop = new AbortController()
      const http = defaultTransportFor(
        {
          id: 'miniflux-c3',
          service: 'miniflux',
          serverUrl: `https://${HANGING_NAME}`,
          username: ''
        },
        SECRET,
        stop.signal
      )
      // The name's lookup never answers; stop the request ourselves. The router is asked, or not,
      // before any connection is tried.
      setTimeout(() => stop.abort(), 100)
      await caught(http.request(get('/x')))
      expect(choose).not.toHaveBeenCalled()
    } finally {
      await router.close()
    }
  })

  it('restarts the deadline for the one retry after a 401', async () => {
    vi.useFakeTimers()
    const slow = SYNC_TIMEOUT_MS - 2_000
    agent.get(ORIGIN).intercept({ path: '/x', method: 'GET' }).reply(401, 'no').delay(slow)
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .reply(200, { ok: 1 }, JSON_TYPE)
      .delay(slow)
    const auth: AuthStrategy = {
      apply: (headers) => {
        headers.authorization = 'Session token=t'
      },
      onUnauthorized: async () => true
    }
    const result = make({ auth }).request(get('/x'))
    // Together the two exchanges take longer than one deadline; each is within its own.
    await vi.advanceTimersByTimeAsync(slow * 2 + 100)
    expect((await result).body).toEqual({ ok: 1 })
  })

  it('restarts the deadline for a sign-in call', async () => {
    vi.useFakeTimers()
    const slow = SYNC_TIMEOUT_MS - 2_000
    agent.get(ORIGIN).intercept({ path: '/login', method: 'POST' }).reply(200, 'Auth=t').delay(slow)
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .reply(200, { ok: 1 }, JSON_TYPE)
      .delay(slow)
    const http = make({
      auth: (send) => ({
        async apply(headers) {
          const res = await send({ method: 'POST', path: '/login', form: { Passwd: SECRET } })
          headers.authorization = `Session token=${String(res.body)}`
        },
        onUnauthorized: async () => false
      })
    })
    const result = http.request(get('/x'))
    // The sign-in and the request together outlast one deadline; each is within its own.
    await vi.advanceTimersByTimeAsync(slow * 2 + 100)
    expect((await result).body).toEqual({ ok: 1 })
  })

  it('maps a direct connect timeout to timeout', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/x', method: 'GET' })
      .replyWithError(new errors.ConnectTimeoutError('Connect Timeout Error'))
    const e = await caught(make().request(get('/x')))
    expect(codeOf(e)).toEqual({ code: 'timeout' })
  })
})

// The shared connection rules (SPEC-guarded-connection #1-#9), run against the real router path:
// no dispatcher is passed, so every request is routed the way production routes it.
const NET_CODES = new Set<string>([
  'timeout',
  'network',
  'private-network',
  'proxy-config',
  'proxy-unreachable',
  'proxy-auth',
  'too-large'
])

function syncHarness(): ConnectionHarness {
  const addresses = {
    public: 'https://sync.raven.test/',
    privateName: 'https://localhost/',
    privateLiteral: 'https://127.0.0.1/'
  }
  return {
    name: 'sync transport',
    address: (kind) => addresses[kind],
    async request(url, options = {}): Promise<Outcome> {
      let http
      try {
        http = createSyncTransport({
          origin: new URL(url).origin,
          auth: basicAuth(USER, SECRET),
          signal: options.caller,
          allowPrivateHost: options.privateHost ?? null,
          // Only the scoped case reaches a plain-http local server.
          requireHttps: options.privateHost === undefined
        })
      } catch {
        return 'refused'
      }
      try {
        await http.request(get('/x'))
        return 'ok'
      } catch (error) {
        if (error instanceof SyncHttpError) {
          const { code } = error.error
          return NET_CODES.has(code) ? (code as Outcome) : 'refused'
        }
        if ((error as Error | undefined)?.name === 'AbortError') return 'caller-abort'
        throw error
      }
    }
  }
}

runConnectionContract(() => syncHarness(), 'sync transport')
