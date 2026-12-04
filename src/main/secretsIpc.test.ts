// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { SecretStore } from './secrets'
import { createSecretsHandlers, isAiSecret } from './secretsIpc'

function fakeStore(): SecretStore & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    set: async (name, value) => (map.set(name, value), { ok: true }),
    get: async (name) => map.get(name),
    has: async (name) => map.has(name),
    delete: async (name) => void map.delete(name)
  }
}

describe('secrets handlers', () => {
  it('passes an ordinary secret through', async () => {
    const store = fakeStore()
    const h = createSecretsHandlers(store)
    expect(await h.set('account-miniflux', 'pw')).toEqual({ ok: true })
    expect(await h.has('account-miniflux')).toBe(true)
    await h.delete('account-miniflux')
    expect(store.map.size).toBe(0)
  })

  it.each(['ai.openai', 'ai.anthropic', 'ai.gemini', 'ai.openrouter', 'ai.anything', 'ai'])(
    'refuses to write %s',
    async (name) => {
      const store = fakeStore()
      expect(await createSecretsHandlers(store).set(name, 'sk-12345678')).toEqual({
        ok: false,
        error: 'invalid-name'
      })
      expect(store.map.size).toBe(0)
    }
  )

  it('refuses to delete an AI key', async () => {
    const store = fakeStore()
    store.map.set('ai.openai', 'sk-12345678')
    await createSecretsHandlers(store).delete('ai.openai')
    expect(store.map.has('ai.openai')).toBe(true)
  })

  it('does not mistake a similar name for the namespace', async () => {
    expect(isAiSecret('aim.x')).toBe(false)
    expect(isAiSecret('mail.ai.x')).toBe(false)
    expect(isAiSecret('ai-x')).toBe(false)
    const store = fakeStore()
    expect(await createSecretsHandlers(store).set('ai-helper', 'v')).toEqual({ ok: true })
  })

  it('refuses names and values that are not strings, and long values', async () => {
    const store = fakeStore()
    const h = createSecretsHandlers(store)
    expect(await h.set(5, 'v')).toEqual({ ok: false, error: 'invalid-name' })
    expect(await h.set('x', 5)).toEqual({ ok: false, error: 'invalid-name' })
    expect(await h.set('x', 'a'.repeat(4097))).toEqual({ ok: false, error: 'invalid-name' })
    expect(await h.has(5)).toBe(false)
    await expect(h.delete(5)).resolves.toBeUndefined()
  })
})
