// @vitest-environment node
import type { LookupAddress } from 'node:dns'
import { describe, expect, it } from 'vitest'
import { guardedLookup as fromFetch } from '../fetch'
import { RAVEN_PRIVATE, guardedLookup, isPrivateAddress, type Resolver } from './address'

const answer =
  (addresses: LookupAddress[]): Resolver =>
  (_host, _options, callback) =>
    callback(null, addresses)

function look(
  allowed: string | null,
  host: string,
  addresses: LookupAddress[],
  all = false
): Promise<{ err: NodeJS.ErrnoException | null; address?: unknown; family?: number }> {
  return new Promise((resolve) => {
    guardedLookup(allowed, answer(addresses))(host, { all }, (err, address, family) =>
      resolve({ err, address, family })
    )
  })
}

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '192.168.1.1',
    '169.254.169.254',
    '::1',
    'fd00::1',
    '::ffff:7f00:1',
    '[::ffff:7f00:1]',
    '::ffff:127.0.0.1'
  ])('treats %s as private', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true)
  })

  it.each(['93.184.216.34', '2606:4700::1111', '::ffff:808:808'])('treats %s as public', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false)
  })
})

describe('guardedLookup', () => {
  it('refuses a name that resolves to a private address, with the one code', async () => {
    const { err } = await look(null, 'evil.example', [{ address: '10.0.0.5', family: 4 }])
    expect(err?.code).toBe(RAVEN_PRIVATE)
  })

  it('refuses when any one of several answers is private', async () => {
    const { err } = await look(null, 'mixed.example', [
      { address: '93.184.216.34', family: 4 },
      { address: '::1', family: 6 }
    ])
    expect(err?.code).toBe(RAVEN_PRIVATE)
  })

  it('allows the scoped host to resolve to a private address', async () => {
    const { err, address } = await look('nas.local', 'nas.local', [
      { address: '192.168.1.20', family: 4 }
    ])
    expect(err).toBeNull()
    expect(address).toBe('192.168.1.20')
  })

  it('passes a public answer through, first address or all', async () => {
    const public4 = { address: '93.184.216.34', family: 4 }
    expect(await look(null, 'site.example', [public4])).toEqual({
      err: null,
      address: '93.184.216.34',
      family: 4
    })
    expect((await look(null, 'site.example', [public4], true)).address).toEqual([public4])
  })

  it('passes a resolver error through unchanged', async () => {
    const failing: Resolver = (_h, _o, callback) =>
      callback(Object.assign(new Error('nope'), { code: 'ENOTFOUND' }), [])
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) =>
      guardedLookup(null, failing)('gone.example', {}, (e) => resolve(e))
    )
    expect(err?.code).toBe('ENOTFOUND')
  })

  it('is the same function fetch.ts re-exports', () => {
    expect(fromFetch).toBe(guardedLookup)
  })
})
