import { describe, expect, it } from 'vitest'
import type { ProxyPrefs } from './types'
import {
  matchesBypass,
  parseBypass,
  parseSystemAnswer,
  proxyUsable,
  repairProxyPrefs,
  routeFor
} from './proxy'

const manual = (over: Partial<ProxyPrefs> = {}): ProxyPrefs => ({
  mode: 'manual',
  protocol: 'http',
  host: 'proxy.example',
  port: 8080,
  username: '',
  hasPassword: false,
  bypass: 'localhost, 127.0.0.1',
  ...over
})

describe('repairProxyPrefs', () => {
  it('keeps good values and repairs one field at a time', () => {
    expect(
      repairProxyPrefs(manual({ protocol: 'socks5', username: 'me', hasPassword: true }))
    ).toEqual(manual({ protocol: 'socks5', username: 'me', hasPassword: true }))
    const bad = repairProxyPrefs({
      mode: 'fast',
      protocol: 'ftp',
      host: 42,
      port: 70000,
      username: {},
      hasPassword: 'yes',
      bypass: null
    })
    expect(bad).toEqual({
      mode: 'none',
      protocol: 'http',
      host: '',
      port: null,
      username: '',
      hasPassword: false,
      bypass: 'localhost, 127.0.0.1'
    })
  })
  it('trims the host and rounds nothing: a non-integer port is dropped', () => {
    expect(repairProxyPrefs({ host: '  p.example ', port: 80.5 })).toMatchObject({
      host: 'p.example',
      port: null
    })
  })
  it('survives non-objects', () => {
    expect(repairProxyPrefs(null).mode).toBe('none')
    expect(repairProxyPrefs('x').mode).toBe('none')
  })
})

describe('proxyUsable', () => {
  it('needs a host-shaped host and a port in range', () => {
    expect(proxyUsable(manual())).toBe(true)
    expect(proxyUsable(manual({ host: '' }))).toBe(false)
    expect(proxyUsable(manual({ host: 'http://p.example' }))).toBe(false)
    expect(proxyUsable(manual({ port: null }))).toBe(false)
    expect(proxyUsable(manual({ host: '[::1]' }))).toBe(true)
  })
})

describe('bypass list', () => {
  const hit = (list: string, host: string): boolean => matchesBypass(host, parseBypass(list))
  it('matches exact hosts, case-insensitively', () => {
    expect(hit('feeds.internal', 'Feeds.Internal')).toBe(true)
    expect(hit('feeds.internal', 'other.internal')).toBe(false)
  })
  it('matches suffixes written *.x or .x, subdomains only', () => {
    expect(hit('*.corp.example', 'a.b.corp.example')).toBe(true)
    expect(hit('.corp.example', 'a.corp.example')).toBe(true)
    expect(hit('*.corp.example', 'corp.example')).toBe(false)
    expect(hit('*.corp.example', 'evilcorp.example')).toBe(false)
  })
  it('matches IPv4 and IPv6 literals and IPv4 CIDR', () => {
    expect(hit('10.1.2.3', '10.1.2.3')).toBe(true)
    expect(hit('10.0.0.0/8', '10.255.0.1')).toBe(true)
    expect(hit('10.0.0.0/8', '11.0.0.1')).toBe(false)
    expect(hit('192.168.1.0/24', '192.168.2.1')).toBe(false)
    expect(hit('[fe80::1]', 'fe80::1')).toBe(true)
    expect(hit('::1', '[::1]')).toBe(true)
  })
  it('splits on commas and whitespace and ignores bad entries', () => {
    expect(hit('a.example  b.example,c.example', 'c.example')).toBe(true)
    expect(hit('10.0.0.0/99, 300.1.1.1/8, a.example:8080, ,', 'a.example')).toBe(false)
    expect(parseBypass('')).toEqual([])
  })
})

describe('parseSystemAnswer', () => {
  it('reads the first entry only', () => {
    expect(parseSystemAnswer('DIRECT')).toEqual({ kind: 'direct' })
    expect(parseSystemAnswer('PROXY a.example:3128; DIRECT')).toEqual({
      kind: 'proxy',
      protocol: 'http',
      host: 'a.example',
      port: 3128
    })
    expect(parseSystemAnswer('HTTPS s.example:443')).toMatchObject({ protocol: 'https' })
    expect(parseSystemAnswer('SOCKS5 [::1]:1080')).toMatchObject({
      protocol: 'socks5',
      host: '[::1]',
      port: 1080
    })
    expect(parseSystemAnswer('SOCKS5 x:1080')).toMatchObject({ protocol: 'socks5' })
  })
  it('refuses what it can not run', () => {
    for (const a of [
      '',
      'SOCKS4 a:1',
      'SOCKS a:1',
      'PROXY a',
      'PROXY a:0',
      'PROXY a:99999',
      'QUIC a:1',
      'junk'
    ]) {
      expect(parseSystemAnswer(a)).toEqual({ kind: 'unsupported' })
    }
  })
})

describe('routeFor', () => {
  const url = 'https://feeds.example/rss'
  it('goes direct under No proxy', () => {
    expect(routeFor(url, { ...manual(), mode: 'none' })).toEqual({ kind: 'direct' })
  })
  it('uses the entered proxy under Manual', () => {
    expect(routeFor(url, manual({ protocol: 'socks5', port: 1080 }))).toEqual({
      kind: 'proxy',
      protocol: 'socks5',
      host: 'proxy.example',
      port: 1080
    })
  })
  it('goes direct for bypassed hosts, also on another hop', () => {
    const prefs = manual({ bypass: '*.internal' })
    expect(routeFor('https://a.internal/x', prefs)).toEqual({ kind: 'direct' })
    expect(routeFor('https://a.example/x', prefs).kind).toBe('proxy')
  })
  it('always goes direct for localhost and loopback, in every mode', () => {
    for (const mode of ['none', 'system', 'manual'] as const) {
      for (const u of [
        'http://localhost/f',
        'http://127.0.0.5/f',
        'http://[::1]/f',
        'http://a.localhost/f'
      ]) {
        expect(routeFor(u, manual({ mode, bypass: '' }), 'PROXY p:1')).toEqual({ kind: 'direct' })
      }
    }
  })
  it('blocks an unusable manual proxy instead of going direct', () => {
    expect(routeFor(url, manual({ host: '' }))).toEqual({ kind: 'blocked', code: 'proxy-config' })
    expect(routeFor(url, manual({ port: null }))).toEqual({ kind: 'blocked', code: 'proxy-config' })
  })
  it('follows the system answer under System, and blocks what it cannot run', () => {
    const prefs = manual({ mode: 'system' })
    expect(routeFor(url, prefs, 'DIRECT')).toEqual({ kind: 'direct' })
    expect(routeFor(url, prefs, 'PROXY p.example:3128')).toMatchObject({
      kind: 'proxy',
      port: 3128
    })
    expect(routeFor(url, prefs, 'SOCKS4 p:1')).toEqual({ kind: 'blocked', code: 'proxy-config' })
    expect(routeFor(url, prefs)).toEqual({ kind: 'blocked', code: 'proxy-config' })
  })
  it('ignores the bypass field under System', () => {
    expect(
      routeFor(url, manual({ mode: 'system', bypass: 'feeds.example' }), 'PROXY p:1').kind
    ).toBe('proxy')
  })
  it('blocks an address it can not read', () => {
    expect(routeFor('not a url', manual())).toEqual({ kind: 'blocked', code: 'proxy-config' })
  })
})
