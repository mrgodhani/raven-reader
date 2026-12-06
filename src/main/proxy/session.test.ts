// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { ProxyPrefs } from '../../shared/types'
import {
  applyProxyToSession,
  applyProxyToSessions,
  BLOCKED_RULES,
  proxyBlocked,
  proxyCredentialsFor,
  sessionProxyConfig
} from './session'

const prefs = (over: Partial<ProxyPrefs> = {}): ProxyPrefs => ({
  mode: 'manual',
  protocol: 'http',
  host: 'proxy.example',
  port: 8080,
  username: '',
  hasPassword: false,
  bypass: 'localhost, 127.0.0.1',
  ...over
})

describe('sessionProxyConfig', () => {
  it('goes direct under No proxy, even if the system has a proxy', () => {
    expect(sessionProxyConfig(prefs({ mode: 'none' }))).toEqual({ mode: 'direct' })
  })
  it('follows the system under System proxy', () => {
    expect(sessionProxyConfig(prefs({ mode: 'system' }))).toEqual({ mode: 'system' })
  })
  it('uses fixed servers for each manual protocol, with the shared bypass list', () => {
    for (const protocol of ['http', 'https', 'socks5'] as const) {
      expect(
        sessionProxyConfig(prefs({ protocol, bypass: 'a.example, .corp.example 10.0.0.0/8 [::1]' }))
      ).toEqual({
        mode: 'fixed_servers',
        proxyRules: `${protocol}://proxy.example:8080`,
        proxyBypassRules: 'a.example,*.corp.example,10.0.0.0/8,[::1],localhost,127.0.0.1,[::1]'
      })
    }
  })
  it('blocks, rather than loads directly, an unusable manual proxy', () => {
    for (const bad of [prefs({ host: '' }), prefs({ port: null })]) {
      expect(sessionProxyConfig(bad)).toEqual({ mode: 'fixed_servers', proxyRules: BLOCKED_RULES })
    }
  })
  it('blocks SOCKS5 with credentials, which Chromium can not send', () => {
    const blocked = { mode: 'fixed_servers', proxyRules: BLOCKED_RULES }
    expect(sessionProxyConfig(prefs({ protocol: 'socks5', username: 'me' }))).toEqual(blocked)
    expect(sessionProxyConfig(prefs({ protocol: 'socks5', hasPassword: true }))).toEqual(blocked)
    expect(sessionProxyConfig(prefs({ protocol: 'http', username: 'me' })).proxyRules).toBe(
      'http://proxy.example:8080'
    )
  })
  it('keeps the blocked proxy off every real address', () => {
    expect(BLOCKED_RULES).toMatch(/\.invalid:\d+$/)
  })
})

describe('applyProxyToSession', () => {
  it('hands the config to the session', async () => {
    const setProxy = vi.fn().mockResolvedValue(undefined)
    await applyProxyToSession({ setProxy }, prefs({ mode: 'none' }))
    expect(setProxy).toHaveBeenCalledWith({ mode: 'direct' })
  })
})

describe('applyProxyToSessions', () => {
  it('gives every session the same config, including a blocked one', async () => {
    const reader = vi.fn().mockResolvedValue(undefined)
    const updater = vi.fn().mockResolvedValue(undefined)
    const blocked = prefs({ protocol: 'socks5', username: 'me' })
    await applyProxyToSessions([{ setProxy: reader }, { setProxy: updater }], blocked)
    expect(reader).toHaveBeenCalledWith({ mode: 'fixed_servers', proxyRules: BLOCKED_RULES })
    expect(updater).toHaveBeenCalledWith({ mode: 'fixed_servers', proxyRules: BLOCKED_RULES })
  })
})

describe('proxyBlocked', () => {
  it('is true only when the settings can’t be used, so requests are refused on purpose', () => {
    expect(proxyBlocked(prefs())).toBe(false)
    expect(proxyBlocked(prefs({ mode: 'none' }))).toBe(false)
    expect(proxyBlocked(prefs({ mode: 'system' }))).toBe(false)
    expect(proxyBlocked(prefs({ host: '' }))).toBe(true)
    expect(proxyBlocked(prefs({ protocol: 'socks5', hasPassword: true }))).toBe(true)
  })
})

describe('proxyCredentialsFor', () => {
  const challenge = { isProxy: true, host: 'Proxy.Example', port: 8080 }
  const auth = prefs({ username: 'me', hasPassword: true })
  it('answers only the configured proxy', () => {
    expect(proxyCredentialsFor(auth, challenge)).toEqual({ username: 'me', needsPassword: true })
    expect(proxyCredentialsFor(auth, { ...challenge, host: 'evil.example' })).toBeNull()
    expect(proxyCredentialsFor(auth, { ...challenge, port: 1 })).toBeNull()
  })
  it('never answers a site’s own login prompt', () => {
    expect(proxyCredentialsFor(auth, { ...challenge, isProxy: false })).toBeNull()
  })
  it('does not answer without a username, for SOCKS5, or outside Manual', () => {
    expect(proxyCredentialsFor(prefs(), challenge)).toBeNull()
    expect(proxyCredentialsFor({ ...auth, protocol: 'socks5' }, challenge)).toBeNull()
    expect(proxyCredentialsFor({ ...auth, mode: 'system' }, challenge)).toBeNull()
  })
})
