import { describe, expect, it } from 'vitest'
import { hostnameOf, isPrivateHost, isSafeExternalUrl, normalizeFeedUrl } from './url'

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

  it('rejects empty, non-web and host-less input', () => {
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
