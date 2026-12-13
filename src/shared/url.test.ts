import { describe, expect, it } from 'vitest'
import {
  canonicalFeedKey,
  hostnameOf,
  isPrivateHost,
  isSafeExternalUrl,
  normalizeFeedUrl,
  schemeVariants
} from './url'

describe('isSafeExternalUrl', () => {
  it('allows http and https links', () => {
    expect(isSafeExternalUrl('https://example.com/post')).toBe(true)
    expect(isSafeExternalUrl('http://example.com')).toBe(true)
  })

  it('refuses every other scheme and garbage input', () => {
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false)
    expect(isSafeExternalUrl('mailto:me@example.com')).toBe(false)
    expect(isSafeExternalUrl('not a url')).toBe(false)
    expect(isSafeExternalUrl('')).toBe(false)
  })
})

describe('normalizeFeedUrl', () => {
  it('adds https when the scheme is missing and trims whitespace', () => {
    expect(normalizeFeedUrl('  marginsandmeasures.com/feed ')).toBe(
      'https://marginsandmeasures.com/feed'
    )
  })

  it('keeps an explicit http or https url', () => {
    expect(normalizeFeedUrl('http://localhost:8080/rss')).toBe('http://localhost:8080/rss')
    expect(normalizeFeedUrl('https://example.org/atom.xml')).toBe('https://example.org/atom.xml')
  })

  it('accepts the feed: and feed:// conventions', () => {
    expect(normalizeFeedUrl('feed://example.com/rss')).toBe('https://example.com/rss')
    expect(normalizeFeedUrl('feed:https://example.com/rss')).toBe('https://example.com/rss')
    expect(normalizeFeedUrl('feed:http://example.com/rss')).toBe('http://example.com/rss')
    expect(normalizeFeedUrl('FEED://example.com/rss')).toBe('https://example.com/rss')
  })

  it('treats host:port without a scheme as a host', () => {
    expect(normalizeFeedUrl('localhost:8080/rss')).toBe('https://localhost:8080/rss')
  })

  it('rejects empty, non-web and host-less input', () => {
    expect(normalizeFeedUrl('mailto:me@example.com')).toBeNull()
    expect(normalizeFeedUrl('feed:ftp://example.com')).toBeNull()
    expect(normalizeFeedUrl('')).toBeNull()
    expect(normalizeFeedUrl('ftp://example.com/feed')).toBeNull()
    expect(normalizeFeedUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeFeedUrl('justaword')).toBeNull()
  })
})

describe('hostnameOf', () => {
  it('returns the hostname without www', () => {
    expect(hostnameOf('https://www.gridtheory.net/feed')).toBe('gridtheory.net')
  })

  it('returns an empty string for invalid urls', () => {
    expect(hostnameOf('nope')).toBe('')
  })
})

describe('isPrivateHost', () => {
  it('flags loopback, link-local, private ranges and local names', () => {
    for (const host of [
      'localhost',
      'feeds.localhost',
      'nas.local',
      '127.0.0.1',
      '10.0.0.8',
      '172.16.4.2',
      '172.31.255.255',
      '192.168.1.20',
      '169.254.169.254',
      '0.0.0.0',
      '[::1]',
      '[fd12:3456::1]',
      '[fe80::1]'
    ]) {
      expect(isPrivateHost(host), host).toBe(true)
    }
  })

  it('flags the hex form of an IPv4-mapped IPv6 address, which is what URL produces', () => {
    for (const host of [
      '[::ffff:7f00:1]',
      '::ffff:7f00:1',
      '[::ffff:a00:1]',
      '[::ffff:c0a8:101]',
      '[::ffff:a9fe:a9fe]',
      '[::FFFF:7F00:1]',
      '[::ffff:127.0.0.1]'
    ]) {
      expect(isPrivateHost(host), host).toBe(true)
    }
  })

  it('leaves public IPv4-mapped IPv6 addresses alone', () => {
    for (const host of ['[::ffff:808:808]', '[::ffff:5db8:d822]']) {
      expect(isPrivateHost(host), host).toBe(false)
    }
  })

  it('answers for a mapped address as it does for the dotted IPv4, as URL spells it', () => {
    for (const dotted of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '169.254.169.254', '8.8.8.8']) {
      const { hostname } = new URL(`http://[::ffff:${dotted}]/`)
      expect(isPrivateHost(hostname), hostname).toBe(isPrivateHost(dotted))
    }
  })

  it('leaves public hosts alone', () => {
    for (const host of [
      'vox.com',
      '172.32.0.1',
      '8.8.8.8',
      'www.youtube.com',
      '[2606:4700::1111]'
    ]) {
      expect(isPrivateHost(host), host).toBe(false)
    }
  })
})

describe('canonicalFeedKey', () => {
  it('ignores scheme, leading www, trailing slash, default port and fragment', () => {
    const key = canonicalFeedKey('https://example.com/feed')
    for (const variant of [
      'http://example.com/feed',
      'https://www.example.com/feed/',
      'http://www.example.com:80/feed',
      'https://example.com:443/feed#top',
      'HTTPS://Example.COM/feed'
    ]) {
      expect(canonicalFeedKey(variant)).toBe(key)
    }
  })

  it('keeps different paths, queries and non-default ports apart', () => {
    expect(canonicalFeedKey('https://example.com/a')).not.toBe(
      canonicalFeedKey('https://example.com/b')
    )
    expect(canonicalFeedKey('https://example.com/f?x=1')).not.toBe(
      canonicalFeedKey('https://example.com/f?x=2')
    )
    expect(canonicalFeedKey('https://example.com:8080/f')).not.toBe(
      canonicalFeedKey('https://example.com/f')
    )
  })

  it('treats the site root with and without a slash as one address', () => {
    expect(canonicalFeedKey('https://example.com')).toBe(canonicalFeedKey('https://example.com/'))
  })

  it('returns an empty string for something that is not a web address', () => {
    expect(canonicalFeedKey('nope')).toBe('')
  })
})

describe('schemeVariants', () => {
  it('puts https first when no scheme or https was typed, then the http twin', () => {
    expect(schemeVariants('example.com/feed')).toEqual([
      'https://example.com/feed',
      'http://example.com/feed'
    ])
    expect(schemeVariants('https://example.com/feed')).toEqual([
      'https://example.com/feed',
      'http://example.com/feed'
    ])
  })

  it('tries an explicit http address as typed, then its https twin', () => {
    expect(schemeVariants('http://example.com/feed')).toEqual([
      'http://example.com/feed',
      'https://example.com/feed'
    ])
  })

  it('returns nothing for input that is not a web address', () => {
    expect(schemeVariants('')).toEqual([])
    expect(schemeVariants('ftp://example.com')).toEqual([])
  })
})
