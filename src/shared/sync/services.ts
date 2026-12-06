// The one table of sync products: one row per service, data only. Product names are never translated.
// Fields hold catalog keys (the add-account form is rendered from them); the server address is data.
import type { MessageKey } from '../i18n/translate'
import type { SyncService } from '../types'
import type { ProtocolId } from './types'

export interface ServiceDescriptor {
  id: SyncService
  /** A product name, the same in every language. */
  name: string
  /** Null until the protocol's adapter ships, so the account says sync isn't available yet. */
  protocol: ProtocolId | null
  /** How the secret reaches each request; the parameters a strategy needs are data here. */
  auth: { kind: 'basic' } | { kind: 'token-header'; header: string } | { kind: 'client-login' }
  /**
   * A fixed origin, or the reader's own server. `basePath` is added after it; `strip` lists paths
   * a reader may paste at the end of the address, taken off before it is saved.
   */
  server:
    | { kind: 'fixed'; origin: string }
    | { kind: 'user'; basePath?: string; strip?: readonly string[] }
  fields: {
    blurb: MessageKey
    secret: MessageKey
    enterSecret: MessageKey
    username?: MessageKey
    enterUsername?: MessageKey
  }
  /** One more line shown when the service refuses the sign-in (say, where to turn API access on). */
  authHint?: MessageKey
  helpUrl?: string
}

export const SERVICES: Record<SyncService, ServiceDescriptor> = {
  miniflux: {
    id: 'miniflux',
    name: 'Miniflux',
    protocol: 'miniflux',
    auth: { kind: 'token-header', header: 'X-Auth-Token' },
    server: { kind: 'user', strip: ['/v1'] },
    fields: {
      blurb: 'settings.accounts.blurbMiniflux',
      secret: 'settings.accounts.apiKey',
      enterSecret: 'settings.accounts.enterApiKey'
    }
  },
  freshrss: {
    id: 'freshrss',
    name: 'FreshRSS',
    protocol: 'greader',
    auth: { kind: 'client-login' },
    server: { kind: 'user', basePath: '/api/greader.php', strip: ['/api', '/i'] },
    fields: {
      blurb: 'settings.accounts.blurbFreshrss',
      secret: 'settings.accounts.apiPassword',
      enterSecret: 'settings.accounts.enterApiPassword',
      username: 'settings.proxy.username',
      enterUsername: 'settings.accounts.enterUsername'
    },
    authHint: 'settings.accounts.freshrssApiHint'
  },
  feedbin: {
    id: 'feedbin',
    name: 'Feedbin',
    protocol: 'feedbin',
    auth: { kind: 'basic' },
    server: { kind: 'fixed', origin: 'https://api.feedbin.com' },
    fields: {
      blurb: 'settings.accounts.blurbFeedbin',
      secret: 'settings.proxy.password',
      enterSecret: 'settings.accounts.enterPassword',
      username: 'settings.accounts.email',
      enterUsername: 'settings.accounts.enterEmail'
    },
    helpUrl: 'https://feedbin.com'
  }
}

export function serviceOf(id: SyncService): ServiceDescriptor {
  return SERVICES[id]
}

/** True when the service's protocol adapter exists, so its account can sync. */
export function isSyncable(service: SyncService): boolean {
  return SERVICES[service].protocol !== null
}
