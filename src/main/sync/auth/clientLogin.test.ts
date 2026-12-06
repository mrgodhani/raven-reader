// @vitest-environment node
// The client-login strategy over the real transport: sign-in, the write token and renew-once
// together, on undici's MockAgent. The strategy's own rules are in auth.test.ts.
import { inspect } from 'node:util'
import { MockAgent } from 'undici'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SyncHttpError, createSyncTransport } from '../transport'
import { clientLoginAuth } from './clientLogin'

const HOST = 'https://fresh.example.test'
const BASE = `${HOST}/api/greader.php`
const PASSWORD = 'api-PASSWORD-secret-77'

let agent: MockAgent
beforeEach(() => {
  agent = new MockAgent()
  agent.disableNetConnect()
})
afterEach(async () => {
  await agent.close()
})

function headersOf(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  const entries = Array.isArray(raw)
    ? raw.reduce<[string, string][]>((acc, v, i) => (i % 2 ? acc : [...acc, [v, raw[i + 1]]]), [])
    : Object.entries((raw ?? {}) as Record<string, string>)
  for (const [k, v] of entries) out[String(k).toLowerCase()] = String(v)
  return out
}

interface Seen {
  path: string
  authorization?: string
  form: URLSearchParams
}

function transport(): { http: ReturnType<typeof createSyncTransport>; seen: Seen[] } {
  const seen: Seen[] = []
  const pool = agent.get(HOST)
  const record = (opts: { path: string; headers?: unknown; body?: unknown }): void => {
    seen.push({
      path: opts.path.replace('/api/greader.php', ''),
      authorization: headersOf(opts.headers).authorization,
      form: new URLSearchParams(typeof opts.body === 'string' ? opts.body : '')
    })
  }
  let sessions = 0
  pool
    .intercept({ path: '/api/greader.php/accounts/ClientLogin', method: 'POST' })
    .reply(200, (opts) => {
      record(opts)
      sessions++
      return `SID=s${sessions}\nLSID=null\nAuth=session-${sessions}\n`
    })
    .persist()
  pool
    .intercept({ path: '/api/greader.php/reader/api/0/token', method: 'GET' })
    .reply(200, (opts) => {
      record(opts)
      return `token-for-${headersOf(opts.headers).authorization?.split('=')[1]}\n`
    })
    .persist()
  // The first write is refused: the session has expired on the server.
  pool
    .intercept({ path: '/api/greader.php/reader/api/0/edit-tag', method: 'POST' })
    .reply(401, (opts) => {
      record(opts)
      return 'Unauthorized!'
    })
  pool
    .intercept({ path: '/api/greader.php/reader/api/0/edit-tag', method: 'POST' })
    .reply(200, (opts) => {
      record(opts)
      return 'OK'
    })
  const http = createSyncTransport({
    origin: BASE,
    auth: (send) => clientLoginAuth('reader', PASSWORD, send),
    dispatcher: agent,
    requireHttps: true
  })
  return { http, seen }
}

describe('client-login over the transport', () => {
  it('signs in, fetches T for a write, and renews both once when the session has expired', async () => {
    const { http, seen } = transport()
    const res = await http.request({
      method: 'POST',
      path: '/reader/api/0/edit-tag',
      form: { i: ['1', '2'], a: 'user/-/state/com.google/read' },
      writeToken: true
    })
    expect(res.body).toBe('OK')
    expect(seen.map((s) => [s.path, s.authorization ?? null])).toEqual([
      ['/accounts/ClientLogin', null],
      ['/reader/api/0/token', 'GoogleLogin auth=session-1'],
      ['/reader/api/0/edit-tag', 'GoogleLogin auth=session-1'],
      ['/accounts/ClientLogin', null],
      ['/reader/api/0/token', 'GoogleLogin auth=session-2'],
      ['/reader/api/0/edit-tag', 'GoogleLogin auth=session-2']
    ])
    expect(seen[0].form.get('Email')).toBe('reader')
    expect(seen[0].form.get('Passwd')).toBe(PASSWORD)
    expect(seen[2].form.getAll('T')).toEqual(['token-for-session-1'])
    expect(seen[5].form.getAll('T')).toEqual(['token-for-session-2'])
    expect(seen[5].form.getAll('i')).toEqual(['1', '2'])
  })

  it('a refused sign-in is sync-auth and shows nothing of the password', async () => {
    agent
      .get(HOST)
      .intercept({ path: '/api/greader.php/accounts/ClientLogin', method: 'POST' })
      .reply(401, `Error=BadAuthentication ${PASSWORD}`, {
        headers: { 'google-bad-token': 'true' }
      })
    const http = createSyncTransport({
      origin: BASE,
      auth: (send) => clientLoginAuth('reader', PASSWORD, send),
      dispatcher: agent,
      requireHttps: true
    })
    let thrown: unknown
    try {
      await http.request({ method: 'GET', path: '/reader/api/0/subscription/list' })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(SyncHttpError)
    expect((thrown as SyncHttpError).error).toEqual({ code: 'sync-auth' })
    expect(inspect(thrown, { depth: 10, showHidden: true })).not.toContain(PASSWORD)
  })
})
