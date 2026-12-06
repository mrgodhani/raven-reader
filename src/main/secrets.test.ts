// @vitest-environment node
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSecretStore, type SecretCrypto } from './secrets'

// Reversible stand-in for Electron's safeStorage, so tests never touch the OS keychain.
const fakeCrypto = (available = true): SecretCrypto => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from(`enc:${s}`).reverse(),
  decryptString: (b) => Buffer.from(b).reverse().toString().replace(/^enc:/, '')
})

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'raven-secrets-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('createSecretStore', () => {
  it('stores a secret encrypted and reads it back', async () => {
    const file = join(dir, 'secrets.json')
    const store = createSecretStore({ file, crypto: fakeCrypto() })
    expect(await store.set('proxy.password', 'hunter2')).toEqual({ ok: true })
    expect(await store.has('proxy.password')).toBe(true)
    expect(await store.get('proxy.password')).toBe('hunter2')
    expect(await readFile(file, 'utf8')).not.toContain('hunter2')
  })

  it('deletes a secret', async () => {
    const store = createSecretStore({ file: join(dir, 'secrets.json'), crypto: fakeCrypto() })
    await store.set('account.miniflux-1', 'token')
    await store.delete('account.miniflux-1')
    expect(await store.has('account.miniflux-1')).toBe(false)
  })

  it('refuses to store plaintext when OS encryption is unavailable', async () => {
    const store = createSecretStore({ file: join(dir, 'secrets.json'), crypto: fakeCrypto(false) })
    expect(await store.set('proxy.password', 'hunter2')).toEqual({
      ok: false,
      error: 'unavailable'
    })
    expect(await store.has('proxy.password')).toBe(false)
  })

  it('rejects malformed secret names', async () => {
    const store = createSecretStore({ file: join(dir, 'secrets.json'), crypto: fakeCrypto() })
    expect(await store.set('../x', 'v')).toEqual({ ok: false, error: 'invalid-name' })
    expect(await store.has('../x')).toBe(false)
  })
})
