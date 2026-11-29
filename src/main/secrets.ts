import { dirname } from 'node:path'
import { createJsonStore } from './store'
import type { SecretResult } from '../shared/types'

/** The subset of Electron's safeStorage the secret store needs, injectable for tests. */
export interface SecretCrypto {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

const NAME = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/

export interface SecretStore {
  set(name: string, value: string): Promise<SecretResult>
  get(name: string): Promise<string | undefined>
  has(name: string): Promise<boolean>
  delete(name: string): Promise<void>
}

/**
 * Passwords and API tokens, encrypted with the OS keychain via safeStorage.
 * Plaintext is never written: without OS encryption the store refuses the secret.
 */
export function createSecretStore(options: { file: string; crypto: SecretCrypto }): SecretStore {
  const { file, crypto } = options
  const key = file.replace(/^.*[\\/]/, '').replace(/\.json$/, '')
  const store = createJsonStore(dirname(file))

  const readAll = async (): Promise<Record<string, string>> => {
    const data = await store.read(key)
    return data && typeof data === 'object' ? (data as Record<string, string>) : {}
  }

  return {
    async set(name, value) {
      if (!NAME.test(name)) return { ok: false, error: 'invalid-name' }
      if (!crypto.isEncryptionAvailable()) return { ok: false, error: 'unavailable' }
      const all = await readAll()
      all[name] = crypto.encryptString(value).toString('base64')
      await store.write(key, all)
      return { ok: true }
    },
    async get(name) {
      if (!NAME.test(name)) return undefined
      const encoded = (await readAll())[name]
      return encoded ? crypto.decryptString(Buffer.from(encoded, 'base64')) : undefined
    },
    async has(name) {
      if (!NAME.test(name)) return false
      return name in (await readAll())
    },
    async delete(name) {
      if (!NAME.test(name)) return
      const all = await readAll()
      delete all[name]
      await store.write(key, all)
    }
  }
}
