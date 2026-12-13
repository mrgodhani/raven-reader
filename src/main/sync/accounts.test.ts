// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { cleanAccountRefs, userServerUrl } from './accounts'

const feedbin = {
  id: 'feedbin-m1x2',
  service: 'feedbin',
  name: 'Work',
  serverUrl: 'https://api.feedbin.com',
  username: 'me@example.com',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
}
const miniflux = {
  id: 'miniflux-1',
  service: 'miniflux',
  serverUrl: 'https://reader.example.com',
  username: '',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
}

describe('userServerUrl', () => {
  it('accepts http(s) addresses, trimmed', () => {
    expect(userServerUrl('  https://reader.example.com/ ')).toBe('https://reader.example.com/')
    expect(userServerUrl('http://reader.example.com:8080/rss')).toBe(
      'http://reader.example.com:8080/rss'
    )
  })
  it.each([
    '',
    '   ',
    'ftp://reader.example.com',
    'javascript:alert(1)',
    'reader.example.com',
    'https://user:pw@reader.example.com',
    'https://user@reader.example.com',
    'x'.repeat(3000)
  ])('refuses %j', (raw) => {
    expect(userServerUrl(raw)).toBeNull()
  })
  it('refuses what is not a string', () => {
    expect(userServerUrl(undefined)).toBeNull()
    expect(userServerUrl(5)).toBeNull()
  })
})

describe('cleanAccountRefs', () => {
  it('rebuilds each account from known fields only', () => {
    expect(cleanAccountRefs([feedbin, miniflux])).toEqual([
      {
        id: 'feedbin-m1x2',
        service: 'feedbin',
        serverUrl: 'https://api.feedbin.com',
        username: 'me@example.com'
      },
      {
        id: 'miniflux-1',
        service: 'miniflux',
        serverUrl: 'https://reader.example.com',
        username: ''
      }
    ])
  })

  it('pins a fixed-server service to its own origin, whatever the renderer says', () => {
    const [ref] = cleanAccountRefs([{ ...feedbin, serverUrl: 'https://evil.example' }])
    expect(ref.serverUrl).toBe('https://api.feedbin.com')
  })

  it('drops accounts whose user server is not a usable web address', () => {
    expect(
      cleanAccountRefs([
        { ...miniflux, serverUrl: 'file:///etc/passwd' },
        { ...miniflux, id: 'miniflux-2', serverUrl: 'https://u:p@reader.example.com' },
        { ...miniflux, id: 'miniflux-3' }
      ]).map((r) => r.id)
    ).toEqual(['miniflux-3'])
  })

  it('drops ids that could not name a secret, and unknown services', () => {
    expect(
      cleanAccountRefs([
        { ...miniflux, id: 'Miniflux 1' },
        { ...miniflux, id: '../x' },
        { ...miniflux, id: 'a'.repeat(201) },
        { ...miniflux, service: 'inoreader' },
        null,
        'x'
      ])
    ).toEqual([])
  })

  it('turns anything that is not a list into no accounts', () => {
    for (const v of [null, undefined, 5, 'x', {}]) expect(cleanAccountRefs(v)).toEqual([])
  })
})
