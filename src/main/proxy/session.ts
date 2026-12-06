// What Chromium's own session does with the proxy choice, for the content the renderer loads
// (article images, favicons, podcast audio and video, embeds). It takes a session-like object so it
// is tested without Electron. Chromium can't send a SOCKS5 password, so that case, and a manual
// proxy that can't be used, are blocked rather than allowed to connect directly.
import { parseBypass, proxyUsable } from '../../shared/proxy'
import type { ProxyPrefs } from '../../shared/types'

export interface SessionProxyConfig {
  mode: 'direct' | 'system' | 'fixed_servers'
  proxyRules?: string
  proxyBypassRules?: string
}

export interface SessionLike {
  setProxy(config: SessionProxyConfig): Promise<void>
}

/** A proxy that never resolves (`.invalid` is reserved), so every request fails and none goes direct. */
export const BLOCKED_RULES = 'socks5://raven-proxy-blocked.invalid:1080'
const ALWAYS_DIRECT = ['localhost', '127.0.0.1', '[::1]']

export function sessionProxyConfig(prefs: ProxyPrefs): SessionProxyConfig {
  if (prefs.mode === 'none') return { mode: 'direct' }
  if (prefs.mode === 'system') return { mode: 'system' }
  const socksWithLogin = prefs.protocol === 'socks5' && (prefs.username !== '' || prefs.hasPassword)
  if (!proxyUsable(prefs) || socksWithLogin)
    return { mode: 'fixed_servers', proxyRules: BLOCKED_RULES }
  return {
    mode: 'fixed_servers',
    proxyRules: `${prefs.protocol}://${prefs.host}:${prefs.port}`,
    proxyBypassRules: [...parseBypass(prefs.bypass).map((r) => r.source), ...ALWAYS_DIRECT].join(
      ','
    )
  }
}

export function applyProxyToSession(session: SessionLike, prefs: ProxyPrefs): Promise<void> {
  return session.setProxy(sessionProxyConfig(prefs))
}

export interface AuthChallenge {
  isProxy: boolean
  host: string
  port: number
}

/**
 * Whether a login challenge is the configured proxy asking, and for whom. A site's own login prompt,
 * another proxy, a SOCKS5 proxy and any mode but Manual are never answered.
 */
export function proxyCredentialsFor(
  prefs: ProxyPrefs,
  challenge: AuthChallenge
): { username: string; needsPassword: boolean } | null {
  if (!challenge.isProxy || prefs.mode !== 'manual' || prefs.protocol === 'socks5') return null
  if (!prefs.username || !proxyUsable(prefs)) return null
  if (challenge.host.toLowerCase() !== prefs.host.toLowerCase() || challenge.port !== prefs.port)
    return null
  return { username: prefs.username, needsPassword: prefs.hasPassword }
}
