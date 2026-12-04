// The generic secrets handlers. Names in the `ai.` namespace are refused here: an AI key can only
// be written through `ai.saveKey`, which checks it with the provider first. No Electron imports.
import type { SecretResult } from '../shared/types'
import type { SecretStore } from './secrets'

const MAX_SECRET_LENGTH = 4096

/** True for `ai` and anything under it (`ai.openai`). */
export const isAiSecret = (name: string): boolean => name === 'ai' || name.startsWith('ai.')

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
        isAiSecret(name)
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
