import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RETRY_AFTER_MS,
  FIRST_SYNC_DAYS,
  PUSH_DEBOUNCE_MS,
  SYNC_MAX_BODY_BYTES,
  SYNC_TIMEOUT_MS,
  parseAccountRefs,
  parseVerifyInput
} from './types'

describe('constants', () => {
  it('match the plan', () => {
    expect(FIRST_SYNC_DAYS).toBe(30)
    expect(SYNC_TIMEOUT_MS).toBe(15_000)
    expect(SYNC_MAX_BODY_BYTES).toBe(20 * 1024 * 1024)
    expect(PUSH_DEBOUNCE_MS).toBe(5_000)
    expect(DEFAULT_RETRY_AFTER_MS).toBe(300_000)
  })
})

describe('parseAccountRefs', () => {
  const ok = { id: 'a1', service: 'feedbin', serverUrl: 'https://api.feedbin.com', username: 'me' }

  it('keeps good rows and rebuilds them from known fields only', () => {
    expect(parseAccountRefs([{ ...ok, secret: 'x', extra: 1 }])).toEqual([ok])
  })

  it('drops bad rows and non-arrays', () => {
    expect(parseAccountRefs('nope')).toEqual([])
    expect(parseAccountRefs(null)).toEqual([])
    const long = 'a'.repeat(201)
    expect(
      parseAccountRefs([
        null,
        7,
        { ...ok, service: 'nope' },
        { ...ok, id: '' },
        { ...ok, id: long },
        { ...ok, serverUrl: 3 },
        { ...ok, username: undefined },
        ok
      ])
    ).toEqual([ok])
  })
})

describe('parseVerifyInput', () => {
  const ok = {
    accountId: 'a1',
    service: 'miniflux',
    serverUrl: 'https://m.example.com',
    secret: 's'
  }

  it('accepts a valid input and drops unknown fields', () => {
    expect(parseVerifyInput({ ...ok, username: 'u', extra: 1 })).toEqual({ ...ok, username: 'u' })
    expect(parseVerifyInput({ accountId: 'a', service: 'feedbin', secret: 's' })).toEqual({
      accountId: 'a',
      service: 'feedbin',
      secret: 's'
    })
  })

  it('rejects what is not usable', () => {
    expect(parseVerifyInput(null)).toBeNull()
    expect(parseVerifyInput('x')).toBeNull()
    expect(parseVerifyInput({ ...ok, service: 'other' })).toBeNull()
    expect(parseVerifyInput({ ...ok, accountId: '' })).toBeNull()
    expect(parseVerifyInput({ ...ok, accountId: 'a'.repeat(201) })).toBeNull()
    expect(parseVerifyInput({ ...ok, secret: '' })).toBeNull()
    expect(parseVerifyInput({ ...ok, secret: 's'.repeat(4097) })).toBeNull()
    expect(parseVerifyInput({ ...ok, secret: 's'.repeat(4096) })).not.toBeNull()
    expect(parseVerifyInput({ ...ok, serverUrl: 5 })).toBeNull()
    expect(parseVerifyInput({ ...ok, username: 5 })).toBeNull()
    expect(parseVerifyInput({ ...ok, accountId: 5 })).toBeNull()
  })
})
