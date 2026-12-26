// The one table of sync products: one row per service, data only. Product names are never translated.
// Fields hold catalog keys (the add-account form is rendered from them); the server address is data.
import type { MessageKey } from '../i18n/translate'
import type { SyncService } from '../types'
import type { ProtocolId } from './types'

/** What a service allows when its feeds and folders are managed from Raven. */
export interface ManageRules {
  /** A feed may be in no folder. */
  unfiled: boolean
  /** A feed may be in several folders at once. Raven shows one of them. */
  severalFolders: boolean
  /** Folders exist on their own. Where they don't, one exists only while it holds a feed. */
  emptyFolders: boolean
  /** Where a deleted folder's feeds go: no folder, the server's default, or where the reader says. */
  deletedFolderFeeds: 'unfiled' | 'default-folder' | 'ask'
  /** Unsubscribing leaves the feed's starred articles on the service. */
  keepsStarred: boolean
  /** The longest folder name; `escaped-bytes` counts UTF-8 after the server escapes it for HTML. */
  folderName: { max: number; unit: 'characters' | 'escaped-bytes'; commas: boolean } | null
  /** Addresses the service follows without looking for a feed there first. */
  uncheckedAddress: RegExp | null
}

export const MANAGE_RULES: Record<SyncService, ManageRules> = {
  feedbin: {
    unfiled: true,
    severalFolders: true,
    emptyFolders: false,
    deletedFolderFeeds: 'unfiled',
    keepsStarred: true,
    folderName: { max: 255, unit: 'characters', commas: false },
    uncheckedAddress: null
  },
  miniflux: {
    unfiled: false,
    severalFolders: false,
    emptyFolders: true,
    deletedFolderFeeds: 'ask',
    keepsStarred: false,
    folderName: null,
    uncheckedAddress: null
  },
  freshrss: {
    unfiled: false,
    severalFolders: false,
    emptyFolders: false,
    deletedFolderFeeds: 'default-folder',
    keepsStarred: false,
    folderName: { max: 191, unit: 'escaped-bytes', commas: true },
    // Since 1.30.0 it takes these for JSON feeds, which it reads only later.
    uncheckedAddress: /(?:\b|_)json(?:\b|_)/i
  }
}

export interface ServiceDescriptor {
  id: SyncService
  /** A product name, the same in every language. */
  name: string
  /** Null until the protocol's adapter ships, so the account says sync isn't available yet. */
  protocol: ProtocolId | null
  /** Its `MANAGE_RULES`, or null until managing it works, which keeps its accounts read-only. */
  manage: ManageRules | null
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
    manage: MANAGE_RULES.miniflux,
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
    manage: null,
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
    manage: MANAGE_RULES.feedbin,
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
