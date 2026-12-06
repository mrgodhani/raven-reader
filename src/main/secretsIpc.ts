// The generic secrets handlers. Two namespaces can't be written here:
// - `ai.`: an AI key is written only through `ai.saveKey`, which checks it with the provider first;
//   it can't be deleted here either.
// - `account.`: a sync account's secret is written only through `sync.verifyAndSave`, which checks
//   it with the service first. Deleting stays allowed: removing an account deletes its key here.
// No Electron imports.
import type { SecretResult } from '../shared/types'
import type { SecretStore } from './secrets'

const MAX_SECRET_LENGTH = 4096

/** True for `ai` and anything under it (`ai.openai`). */
export const isAiSecret = (name: string): boolean => name === 'ai' || name.startsWith('ai.')

/** True for `account` and anything under it (`account.feedbin-m1x2`). */
export const isAccountSecret = (name: string): boolean =>
  name === 'account' || name.startsWith('account.')

export function createSecretsHandlers(secrets: SecretStore): {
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
      return secrets.set(name, value)
    },
    async has(name) {
      return typeof name === 'string' ? secrets.has(name) : false
    },
    async delete(name) {
      if (typeof name !== 'string' || isAiSecret(name)) return
      await secrets.delete(name)
    }
  }
}
