import { describe, expect, it } from 'vitest'
import en from '../i18n/catalogs/en.json'
import { SERVICES, isSyncable, serviceOf } from './services'

describe('SERVICES', () => {
  it('describes the three products', () => {
    expect(Object.keys(SERVICES).sort()).toEqual(['feedbin', 'freshrss', 'miniflux'])
    expect(serviceOf('feedbin')).toMatchObject({
      name: 'Feedbin',
      protocol: 'feedbin',
      auth: 'basic',
      server: { kind: 'fixed', origin: 'https://api.feedbin.com' },
      helpUrl: 'https://feedbin.com'
    })
    expect(serviceOf('miniflux')).toMatchObject({ protocol: null, auth: 'token-header' })
    expect(serviceOf('miniflux').server).toEqual({ kind: 'user' })
    expect(serviceOf('freshrss')).toMatchObject({
      protocol: null,
      auth: 'client-login',
      server: { kind: 'user', basePath: '/api/greader.php' }
    })
  })

  it('is syncable only when a protocol adapter exists', () => {
    expect(isSyncable('feedbin')).toBe(true)
    expect(isSyncable('miniflux')).toBe(false)
    expect(isSyncable('freshrss')).toBe(false)
  })

  it('refers only to keys that exist in the English catalog', () => {
    const has = (key: string): boolean =>
      typeof key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], en) ===
      'string'
    for (const s of Object.values(SERVICES)) {
      for (const key of Object.values(s.fields)) expect(has(key)).toBe(true)
    }
  })
})
