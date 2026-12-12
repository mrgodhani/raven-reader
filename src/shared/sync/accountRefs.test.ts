// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { accountsSlice, cleanAccountRefs, MAX_ACCOUNTS } from './accountRefs'

const good = (n: number): Record<string, unknown> => ({
  id: `feedbin-${n}`,
  service: 'feedbin',
  name: 'Work',
  serverUrl: 'https://api.feedbin.com',
  username: 'me@example.com',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
})

describe('accountsSlice', () => {
  it('is keyed accounts', () => {
    expect(accountsSlice.key).toBe('accounts')
  })

  it('defaults to a fresh empty list each time', () => {
    const a = accountsSlice.defaults()
    expect(a).toEqual([])
    a.push({} as never)
    expect(accountsSlice.defaults()).toEqual([])
  })

  it('repairs anything that is not a list to none', () => {
    expect(accountsSlice.repair(undefined)).toEqual([])
    expect(accountsSlice.repair('x')).toEqual([])
  })

  it('refuses a call that is not a list or is too long', () => {
    for (const v of [null, {}, 'x', new Array(MAX_ACCOUNTS + 1).fill(good(1))]) {
      expect(() => accountsSlice.parse(v)).toThrow('Invalid accounts')
    }
  })

  it('accepts an empty list and a list of exactly the limit', () => {
    expect(accountsSlice.parse([])).toEqual([])
    const list = Array.from({ length: MAX_ACCOUNTS }, (_, i) => good(i))
    expect(accountsSlice.parse(list)).toHaveLength(MAX_ACCOUNTS)
  })

  it('keeps good rows and drops bad ones, as cleanAccountRefs does', () => {
    const mixed = [good(1), { id: 5 }, { ...good(2), id: 'Bad Id!' }, good(3)]
    const out = accountsSlice.parse(mixed)
    expect(out.map((r) => r.id)).toEqual(['feedbin-1', 'feedbin-3'])
    expect(out).toEqual(cleanAccountRefs(mixed))
  })
})
