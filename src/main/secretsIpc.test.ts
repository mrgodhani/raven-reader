// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { SecretBinding } from './secretBinding'
import type { SecretStore } from './secrets'
import { createSecretsHandlers, isAccountSecret, isAiSecret } from './secretsIpc'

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

  it.each(['account.feedbin-m1x2', 'account.miniflux-1', 'account'])(
    'refuses to write the sync account key %s (only sync.verifyAndSave writes it)',
    async (name) => {
      const store = fakeStore()
      expect(await createSecretsHandlers(store).set(name, 'pw')).toEqual({
        ok: false,
        error: 'invalid-name'
      })
      expect(store.map.size).toBe(0)
    }
  )

  it('still deletes a removed sync account’s key', async () => {
    const store = fakeStore()
    store.map.set('account.feedbin-m1x2', 'pw')
    await createSecretsHandlers(store).delete('account.feedbin-m1x2')
    expect(store.map.has('account.feedbin-m1x2')).toBe(false)
  })

  it('does not mistake a similar name for the account namespace', () => {
    expect(isAccountSecret('account.x')).toBe(true)
    expect(isAccountSecret('account')).toBe(true)
    expect(isAccountSecret('accounts.x')).toBe(false)
    expect(isAccountSecret('account-miniflux')).toBe(false)
    expect(isAccountSecret('my.account.x')).toBe(false)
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

  describe('binding the proxy password to the proxy it was saved for', () => {
    function withBinding(scope: string | null) {
      const bound = new Map<string, string>()
      const binding: Pick<SecretBinding, 'bind' | 'forget'> = {
        bind: vi.fn(async (name, s) => void bound.set(name, s)),
        forget: vi.fn(async (name) => void bound.delete(name))
      }
      const store = fakeStore()
      const h = createSecretsHandlers(store, { binding, proxyScope: () => scope })
      return { h, store, bound, binding }
    }

    it('binds a saved proxy password to the current proxy scope', async () => {
      const { h, bound } = withBinding('http://proxy.example:8080')
      expect(await h.set('proxy.password', 'pw')).toEqual({ ok: true })
      expect([...bound]).toEqual([['proxy.password', 'http://proxy.example:8080']])
    })

    it('binds the scope as it is when the secret is saved, not when the handlers were made', async () => {
      let scope: string | null = 'http://a.example:1'
      const bound = new Map<string, string>()
      const h = createSecretsHandlers(fakeStore(), {
        binding: { bind: async (n, s) => void bound.set(n, s), forget: async () => {} },
        proxyScope: () => scope
      })
      scope = 'http://b.example:2'
      await h.set('proxy.password', 'pw')
      expect(bound.get('proxy.password')).toBe('http://b.example:2')
    })

    // A password that belongs to no proxy could only ever be bound later from settings a page
    // wrote, so it isn't kept at all; Settings offers Save only once the host and port are valid.
    it('with no usable proxy, refuses the password and keeps the saved one as it was', async () => {
      const { h, store, bound, binding } = withBinding(null)
      store.map.set('proxy.password', 'old')
      bound.set('proxy.password', 'http://old.example:1')
      expect(await h.set('proxy.password', 'pw')).toEqual({ ok: false, error: 'invalid-name' })
      expect(store.map.get('proxy.password')).toBe('old')
      expect(binding.bind).not.toHaveBeenCalled()
      expect(bound.get('proxy.password')).toBe('http://old.example:1')
    })

    it('binds nothing when the store refuses the secret', async () => {
      const bound = new Map<string, string>()
      const store = fakeStore()
      store.set = async () => ({ ok: false, error: 'unavailable' })
      const h = createSecretsHandlers(store, {
        binding: { bind: async (n, s) => void bound.set(n, s), forget: async () => {} },
        proxyScope: () => 'http://p:1'
      })
      expect(await h.set('proxy.password', 'pw')).toEqual({ ok: false, error: 'unavailable' })
      expect(bound.size).toBe(0)
    })

    it('does not bind any other secret', async () => {
      const { h, binding } = withBinding('http://p:1')
      await h.set('something-else', 'v')
      expect(binding.bind).not.toHaveBeenCalled()
    })

    it('forgets the scope when the proxy password, or a sync account’s secret, is deleted', async () => {
      const { h, bound, binding } = withBinding('http://p:1')
      bound.set('proxy.password', 'http://p:1')
      bound.set('account.feedbin-1', 'https://api.feedbin.com')
      await h.delete('proxy.password')
      await h.delete('account.feedbin-1')
      expect(bound.size).toBe(0)
      await h.delete('other')
      expect(binding.forget).toHaveBeenCalledTimes(2)
    })
  })
})
