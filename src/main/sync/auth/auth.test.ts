// @vitest-environment node
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { basicAuth } from './basic'
import { tokenHeaderAuth } from './tokenHeader'
import type { AuthStrategy } from './types'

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
