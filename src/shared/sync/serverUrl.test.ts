import { describe, expect, it } from 'vitest'
import { normaliseServerUrl } from './serverUrl'

describe('normaliseServerUrl', () => {
  it.each([
    ['miniflux', 'reader.example.com', 'https://reader.example.com'],
    ['miniflux', '  https://reader.example.com/  ', 'https://reader.example.com'],
    ['miniflux', 'https://reader.example.com/v1', 'https://reader.example.com'],
    ['miniflux', 'https://reader.example.com/v1/', 'https://reader.example.com'],
    ['miniflux', 'https://example.com/miniflux/v1', 'https://example.com/miniflux'],
    ['miniflux', 'HTTPS://Reader.Example.com/V1', 'HTTPS://Reader.Example.com'],
    ['freshrss', 'rss.example.com', 'https://rss.example.com'],
    ['freshrss', 'https://rss.example.com/i/', 'https://rss.example.com'],
    ['freshrss', 'https://rss.example.com/api/greader.php', 'https://rss.example.com'],
    ['freshrss', 'https://rss.example.com/api/greader.php/', 'https://rss.example.com'],
    ['freshrss', 'https://rss.example.com/api', 'https://rss.example.com'],
    ['freshrss', 'https://example.com/freshrss/p/i/', 'https://example.com/freshrss/p'],
    ['freshrss', 'https://example.com/freshrss/api/greader.php', 'https://example.com/freshrss'],
    ['feedbin', 'https://api.feedbin.com/', 'https://api.feedbin.com']
  ] as const)('%s: %s → %s', (service, raw, expected) => {
    expect(normaliseServerUrl(service, raw)).toBe(expected)
  })

  it('keeps a plain http address as typed, for the transport to refuse', () => {
    expect(normaliseServerUrl('miniflux', 'http://reader.example.com/v1')).toBe(
      'http://reader.example.com'
    )
  })

  it('strips only whole path segments, and only one service suffix', () => {
    expect(normaliseServerUrl('miniflux', 'https://example.com/apiv1')).toBe(
      'https://example.com/apiv1'
    )
    expect(normaliseServerUrl('freshrss', 'https://example.com/wiki')).toBe(
      'https://example.com/wiki'
    )
  })

  it('returns an empty string for an empty field', () => {
    expect(normaliseServerUrl('miniflux', '   ')).toBe('')
  })
})
