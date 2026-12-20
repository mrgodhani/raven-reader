// The generic secrets handlers. Two namespaces can't be written here:
// - `ai.`: an AI key is written only through `ai.saveKey`, which checks it with the provider first;
//   it can't be deleted here either.
// - `account.`: a sync account's secret is written only through `sync.verifyAndSave`, which checks
//   it with the service first. Deleting stays allowed: removing an account deletes its key here.
// No Electron imports.
import type { SecretResult } from '../shared/types'
import type { SecretBinding } from './secretBinding'
import type { SecretStore } from './secrets'

const MAX_SECRET_LENGTH = 4096

/** True for `ai` and anything under it (`ai.openai`). */
export const isAiSecret = (name: string): boolean => name === 'ai' || name.startsWith('ai.')

/** True for `account` and anything under it (`account.feedbin-m1x2`). */
export const isAccountSecret = (name: string): boolean =>
  name === 'account' || name.startsWith('account.')

/**
 * Where a saved secret may be sent. The proxy password is bound to the proxy configured when it is
 * saved, and a secret's scope is forgotten when it is deleted.
 */
export interface SecretScopes {
  binding: Pick<SecretBinding, 'bind' | 'forget'>
  /** The manual proxy's scope now, from main's own copy of the settings; null when unusable. */
  proxyScope(): string | null
}

const PROXY_PASSWORD = 'proxy.password'

export function createSecretsHandlers(
  secrets: SecretStore,
  scopes?: SecretScopes
): {
  set(name: unknown, value: unknown): Promise<SecretResult>
  has(name: unknown): Promise<boolean>
  delete(name: unknown): Promise<void>
} {
  return {
    async set(name, value) {
      if (
        typeof name !== 'string' ||
        typeof value !== 'string' ||
        value.length > MAX_SECRET_LENGTH ||
        isAiSecret(name) ||
        isAccountSecret(name)
      ) {
        return { ok: false, error: 'invalid-name' }
      }
      // The proxy password belongs to the proxy configured as it is saved. With no usable proxy
      // it would belong to none, so it isn't kept (Settings offers Save only for a valid one).
      const scope = scopes && name === PROXY_PASSWORD ? scopes.proxyScope() : undefined
      if (scope === null) return { ok: false, error: 'invalid-name' }
      const result = await secrets.set(name, value)
      if (result.ok && scopes && scope !== undefined) await scopes.binding.bind(name, scope)
      return result
    },
    async has(name) {
      return typeof name === 'string' ? secrets.has(name) : false
    },
    async delete(name) {
      if (typeof name !== 'string' || isAiSecret(name)) return
      await secrets.delete(name)
      if (scopes && (name === PROXY_PASSWORD || isAccountSecret(name))) {
        await scopes.binding.forget(name)
      }
    }
  }
}
