import { describe, expect, it } from 'vitest'
import en from '../i18n/catalogs/en.json'
import { MANAGE_RULES, SERVICES, isSyncable, serviceOf } from './services'

describe('SERVICES', () => {
  it('describes the three products', () => {
    expect(Object.keys(SERVICES).sort()).toEqual(['feedbin', 'freshrss', 'miniflux'])
    expect(serviceOf('feedbin')).toMatchObject({
      name: 'Feedbin',
      protocol: 'feedbin',
      auth: { kind: 'basic' },
      server: { kind: 'fixed', origin: 'https://api.feedbin.com' },
      helpUrl: 'https://feedbin.com'
    })
    expect(serviceOf('miniflux')).toMatchObject({
      protocol: 'miniflux',
      auth: { kind: 'token-header', header: 'X-Auth-Token' }
    })
    expect(serviceOf('miniflux').server).toEqual({ kind: 'user', strip: ['/v1'] })
    expect(serviceOf('freshrss')).toMatchObject({
      protocol: 'greader',
      auth: { kind: 'client-login' },
      server: { kind: 'user', basePath: '/api/greader.php', strip: ['/api', '/i'] }
    })
  })

  it('is syncable when a protocol adapter exists: every shipped row has one', () => {
    expect(isSyncable('feedbin')).toBe(true)
    expect(isSyncable('miniflux')).toBe(true)
    expect(isSyncable('freshrss')).toBe(true)
  })

  it('is managed from Raven on Miniflux and Feedbin, by their own rules', () => {
    expect(SERVICES.miniflux.manage).toBe(MANAGE_RULES.miniflux)
    expect(SERVICES.feedbin.manage).toBe(MANAGE_RULES.feedbin)
    expect(SERVICES.freshrss.manage).toBeNull()
  })

  it('says what each service allows', () => {
    // Only Miniflux deletes a folder's feeds with it, so only there does the reader choose.
    expect(MANAGE_RULES.miniflux).toMatchObject({ deletedFolderFeeds: 'ask', emptyFolders: true })
    expect(MANAGE_RULES.freshrss).toMatchObject({ unfiled: false, keepsStarred: false })
    expect(MANAGE_RULES.feedbin).toMatchObject({ unfiled: true, keepsStarred: true })
    expect(MANAGE_RULES.feedbin.folderName).toMatchObject({ max: 255, commas: false })
  })

  it('refers only to keys that exist in the English catalog', () => {
    const has = (key: string): boolean =>
      typeof key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], en) ===
      'string'
    for (const s of Object.values(SERVICES)) {
      for (const key of Object.values(s.fields)) expect(has(key)).toBe(true)
      if (s.authHint) expect(has(s.authHint)).toBe(true)
    }
  })
})
