// @vitest-environment node
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import type { CodedError } from '../../../shared/errors'
import type { SyncRequest, SyncResponse } from '../protocols/types'
import { SyncHttpError } from '../transport'
import { basicAuth } from './basic'
import { clientLoginAuth } from './clientLogin'
import { tokenHeaderAuth } from './tokenHeader'
import type { AuthStrategy, UnauthenticatedSend } from './types'

const SECRET = 'pa55-wörd-SECRET-0123'

/** Everything a caller could read off a strategy without calling it. */
function surface(strategy: AuthStrategy): string {
  const own = Object.getOwnPropertyNames(strategy).map((k) =>
    String((strategy as unknown as Record<string, unknown>)[k])
  )
  return [
    String(strategy),
    JSON.stringify(strategy),
    inspect(strategy, { depth: 10, showHidden: true, getters: true }),
    ...own
  ].join('\n')
}

describe('basicAuth', () => {
  it('sets Authorization: Basic with UTF-8 base64 of username:secret', async () => {
    const headers: Record<string, string> = {}
    await basicAuth('reader@example.com', SECRET).apply(headers)
    const expected = Buffer.from(`reader@example.com:${SECRET}`, 'utf8').toString('base64')
    expect(headers).toEqual({ authorization: `Basic ${expected}` })
  })

  it('applies the same header on every request', async () => {
    const auth = basicAuth('u', SECRET)
    const a: Record<string, string> = {}
    const b: Record<string, string> = { accept: 'application/json' }
    await auth.apply(a)
    await auth.apply(b)
    expect(a.authorization).toBe(b.authorization)
    expect(b.accept).toBe('application/json')
  })

  it('replaces an Authorization header in any case', async () => {
    const headers: Record<string, string> = { Authorization: 'Bearer other' }
    await basicAuth('u', SECRET).apply(headers)
    expect(Object.keys(headers)).toEqual(['authorization'])
  })

  it('cannot renew: onUnauthorized resolves false', async () => {
    await expect(basicAuth('u', SECRET).onUnauthorized()).resolves.toBe(false)
  })

  it('reveals neither the secret nor the header value', async () => {
    const auth = basicAuth('reader@example.com', SECRET)
    const headers: Record<string, string> = {}
    await auth.apply(headers)
    const text = surface(auth)
    expect(text).not.toContain(SECRET)
    expect(text).not.toContain(headers.authorization)
    expect(text).not.toContain(headers.authorization.slice('Basic '.length))
  })
})

describe('tokenHeaderAuth', () => {
  it('sets the named header to the secret, as a lower-case name', async () => {
    const headers: Record<string, string> = {}
    await tokenHeaderAuth('X-Auth-Token', SECRET).apply(headers)
    expect(headers).toEqual({ 'x-auth-token': SECRET })
  })

  it('replaces the same header in any case', async () => {
    const headers: Record<string, string> = { 'X-AUTH-TOKEN': 'old', accept: '*/*' }
    await tokenHeaderAuth('X-Auth-Token', SECRET).apply(headers)
    expect(headers).toEqual({ accept: '*/*', 'x-auth-token': SECRET })
  })

  it('cannot renew: onUnauthorized resolves false', async () => {
    await expect(tokenHeaderAuth('X-Auth-Token', SECRET).onUnauthorized()).resolves.toBe(false)
  })

  it('refuses a header name that is not a plain token, without echoing the secret', () => {
    for (const name of ['', 'X Auth', 'X-Auth\r\nHost', 'Host:']) {
      let thrown: unknown
      try {
        tokenHeaderAuth(name, SECRET)
      } catch (e) {
        thrown = e
      }
      expect(thrown).toBeInstanceOf(Error)
      expect(inspect(thrown, { depth: 10 })).not.toContain(SECRET)
    }
  })

  it('reveals nothing of the secret', () => {
    expect(surface(tokenHeaderAuth('X-Auth-Token', SECRET))).not.toContain(SECRET)
  })
})

describe('clientLoginAuth', () => {
  const SESSION = 'SESSION-a1b2c3-SECRET/xyz'
  const TOKEN = 'TOKEN-q9w8e7-SECRET'

  interface Seen {
    req: SyncRequest
  }

  /** A fake unauthenticated sender: answers by "METHOD path", recording each request. */
  function fakeSend(answers: Record<string, Array<() => SyncResponse>>): {
    send: UnauthenticatedSend
    seen: Seen[]
  } {
    const seen: Seen[] = []
    const send: UnauthenticatedSend = async (req) => {
      seen.push({ req })
      const queue = answers[`${req.method} ${req.path}`]
      const next = queue?.length && queue.length > 1 ? queue.shift()! : queue?.[0]
      if (!next) throw new SyncHttpError({ code: 'http', status: 404 })
      return next()
    }
    return { send, seen }
  }

  const text =
    (body: string): (() => SyncResponse) =>
    () => ({
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
      body,
      notModified: false
    })
  const refuse =
    (code: CodedError): (() => SyncResponse) =>
    () => {
      throw new SyncHttpError(code)
    }
  const login = (session = SESSION): (() => SyncResponse) =>
    text(`SID=${session}\nLSID=null\nAuth=${session}\n`)

  const LOGIN = 'POST /accounts/ClientLogin'
  const TOKEN_CALL = 'GET /reader/api/0/token'

  async function codeOf(work: unknown): Promise<CodedError> {
    try {
      await work
    } catch (error) {
      expect(error).toBeInstanceOf(SyncHttpError)
      return (error as SyncHttpError).error
    }
    throw new Error('expected a coded failure')
  }

  it('signs in lazily, once, and sends the GoogleLogin header', async () => {
    const { send, seen } = fakeSend({ [LOGIN]: [login()] })
    const auth = clientLoginAuth('reader', SECRET, send)
    expect(seen).toEqual([])
    const a: Record<string, string> = { Authorization: 'Bearer other' }
    await auth.apply(a)
    const b: Record<string, string> = {}
    await auth.apply(b)
    expect(a).toEqual({ authorization: `GoogleLogin auth=${SESSION}` })
    expect(b).toEqual(a)
    expect(seen.map((s) => s.req)).toEqual([
      { method: 'POST', path: '/accounts/ClientLogin', form: { Email: 'reader', Passwd: SECRET } }
    ])
  })

  it('reads the Auth line wherever it is, with CRLF line ends', async () => {
    const { send } = fakeSend({ [LOGIN]: [text(`SID=x\r\nAuth=${SESSION}\r\nLSID=y\r\n`)] })
    const headers: Record<string, string> = {}
    await clientLoginAuth('reader', SECRET, send).apply(headers)
    expect(headers.authorization).toBe(`GoogleLogin auth=${SESSION}`)
  })

  it('signs in once when several requests start together', async () => {
    const { send, seen } = fakeSend({ [LOGIN]: [login()] })
    const auth = clientLoginAuth('reader', SECRET, send)
    await Promise.all([auth.apply({}), auth.apply({}), auth.apply({})])
    expect(seen).toHaveLength(1)
  })

  it('a 401 at sign-in is sync-auth', async () => {
    const { send } = fakeSend({ [LOGIN]: [refuse({ code: 'sync-auth' })] })
    expect(await codeOf(clientLoginAuth('reader', SECRET, send).apply({}))).toEqual({
      code: 'sync-auth'
    })
  })

  it('a 404, or a page with no Auth line, at sign-in is sync-not-found', async () => {
    const missing = fakeSend({})
    expect(await codeOf(clientLoginAuth('reader', SECRET, missing.send).apply({}))).toEqual({
      code: 'sync-not-found'
    })
    for (const body of ['<!doctype html><title>Log in</title>', 'Auth=', { Auth: SESSION }]) {
      const page = fakeSend({
        [LOGIN]: [() => ({ status: 200, headers: {}, body, notModified: false })]
      })
      expect(await codeOf(clientLoginAuth('reader', SECRET, page.send).apply({}))).toEqual({
        code: 'sync-not-found'
      })
    }
  })

  it('refuses a session that would break the header', async () => {
    const { send } = fakeSend({ [LOGIN]: [text('Auth=abc def\n')] })
    expect(await codeOf(clientLoginAuth('reader', SECRET, send).apply({}))).toEqual({
      code: 'sync-bad-response'
    })
  })

  it('passes other failures through unchanged', async () => {
    const { send } = fakeSend({ [LOGIN]: [refuse({ code: 'timeout' })] })
    expect(await codeOf(clientLoginAuth('reader', SECRET, send).apply({}))).toEqual({
      code: 'timeout'
    })
  })

  it('fetches the write token once, with the session, and returns it as T', async () => {
    const { send, seen } = fakeSend({ [LOGIN]: [login()], [TOKEN_CALL]: [text(`${TOKEN}\n`)] })
    const auth = clientLoginAuth('reader', SECRET, send)
    expect(await auth.writeFields!()).toEqual({ T: TOKEN })
    expect(await auth.writeFields!()).toEqual({ T: TOKEN })
    expect(seen.map((s) => `${s.req.method} ${s.req.path}`)).toEqual([LOGIN, TOKEN_CALL])
    expect(seen[1].req.headers).toEqual({ authorization: `GoogleLogin auth=${SESSION}` })
  })

  it('refuses an empty or malformed write token', async () => {
    for (const body of ['', '  \n', 'two\nlines', 'has space']) {
      const { send } = fakeSend({ [LOGIN]: [login()], [TOKEN_CALL]: [text(body)] })
      expect(await codeOf(clientLoginAuth('reader', SECRET, send).writeFields!())).toEqual({
        code: 'sync-bad-response'
      })
    }
  })

  it('renews the session and the write token on onUnauthorized', async () => {
    const { send, seen } = fakeSend({
      [LOGIN]: [login('SESSION-1'), login('SESSION-2')],
      [TOKEN_CALL]: [text('TOKEN-1'), text('TOKEN-2')]
    })
    const auth = clientLoginAuth('reader', SECRET, send)
    const before: Record<string, string> = {}
    await auth.apply(before)
    expect(await auth.writeFields!()).toEqual({ T: 'TOKEN-1' })
    await expect(auth.onUnauthorized()).resolves.toBe(true)
    const after: Record<string, string> = {}
    await auth.apply(after)
    expect(before.authorization).toBe('GoogleLogin auth=SESSION-1')
    expect(after.authorization).toBe('GoogleLogin auth=SESSION-2')
    expect(await auth.writeFields!()).toEqual({ T: 'TOKEN-2' })
    expect(seen.filter((s) => s.req.path === '/accounts/ClientLogin')).toHaveLength(2)
  })

  it('signs in again once when the token call says the session has expired', async () => {
    const { send, seen } = fakeSend({
      [LOGIN]: [login('SESSION-1'), login('SESSION-2')],
      [TOKEN_CALL]: [refuse({ code: 'sync-auth' }), text(TOKEN)]
    })
    const auth = clientLoginAuth('reader', SECRET, send)
    await auth.apply({})
    expect(await auth.writeFields!()).toEqual({ T: TOKEN })
    expect(seen.map((s) => s.req.headers?.authorization ?? s.req.path)).toEqual([
      '/accounts/ClientLogin',
      'GoogleLogin auth=SESSION-1',
      '/accounts/ClientLogin',
      'GoogleLogin auth=SESSION-2'
    ])
    // The token fetched after signing in again is the one kept.
    expect(await auth.writeFields!()).toEqual({ T: TOKEN })
    expect(seen).toHaveLength(4)
  })

  it('does not sign in again when the token call fails for another reason', async () => {
    for (const code of ['timeout', 'sync-server', 'sync-rate-limit'] as const) {
      const { send, seen } = fakeSend({
        [LOGIN]: [login('SESSION-1'), login('SESSION-2')],
        [TOKEN_CALL]: [refuse({ code }), text(TOKEN)]
      })
      const auth = clientLoginAuth('reader', SECRET, send)
      expect(await codeOf(auth.writeFields!())).toEqual({ code })
      expect(seen.filter((s) => s.req.path === '/accounts/ClientLogin')).toHaveLength(1)
      // The failure isn't kept: the next write asks again, on the same session.
      expect(await auth.writeFields!()).toEqual({ T: TOKEN })
      expect(seen.filter((s) => s.req.path === '/accounts/ClientLogin')).toHaveLength(1)
    }
  })

  it('a write token asked for with a refused sign-in is sync-auth, with no second try', async () => {
    const { send, seen } = fakeSend({ [LOGIN]: [refuse({ code: 'sync-auth' }), login()] })
    expect(await codeOf(clientLoginAuth('reader', SECRET, send).writeFields!())).toEqual({
      code: 'sync-auth'
    })
    expect(seen).toHaveLength(1)
  })

  it('a renewal refused at sign-in is sync-auth', async () => {
    const { send } = fakeSend({
      [LOGIN]: [login(), refuse({ code: 'sync-auth' })]
    })
    const auth = clientLoginAuth('reader', SECRET, send)
    await auth.apply({})
    expect(await codeOf(auth.onUnauthorized())).toEqual({ code: 'sync-auth' })
  })

  it('reveals neither the password, the session nor the write token', async () => {
    const { send } = fakeSend({ [LOGIN]: [login()], [TOKEN_CALL]: [text(TOKEN)] })
    const auth = clientLoginAuth('reader', SECRET, send)
    await auth.apply({})
    await auth.writeFields!()
    const shown = surface(auth)
    for (const secret of [SECRET, SESSION, TOKEN]) expect(shown).not.toContain(secret)
    const failing = fakeSend({ [LOGIN]: [text('Auth=abc def\n')] })
    let thrown: unknown
    try {
      await clientLoginAuth('reader', SECRET, failing.send).apply({})
    } catch (error) {
      thrown = error
    }
    const text2 = inspect(thrown, { depth: 10, showHidden: true })
    expect(text2).not.toContain(SECRET)
    expect(text2).not.toContain('abc def')
  })
})
