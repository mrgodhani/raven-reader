// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { repairProxyPrefs } from '../shared/proxy'
import type { ProxyPrefs } from '../shared/types'
import type { SyncAccountRef } from '../shared/sync/types'
import {
  accountSecretScope,
  loadSecretBinding,
  proxyRouteScope,
  proxySecretScope,
  secretScopesStore,
  usableAccountSecret,
  usableProxyPassword,
  usableProxyPasswordFor
} from './secretBinding'
import { createStoreHandlers } from './storeIpc'
import { createJsonStore } from './store'

function memoryStore(initial?: unknown) {
  const files = new Map<string, unknown>()
  if (initial !== undefined) files.set('secret-scopes', initial)
  return {
    files,
    read: vi.fn(async (key: string) => files.get(key)),
    write: vi.fn(async (key: string, value: unknown) => void files.set(key, structuredClone(value)))
  }
}

const ref = (over: Partial<SyncAccountRef> = {}): SyncAccountRef => ({
  id: 'miniflux-1',
  service: 'miniflux',
  serverUrl: 'https://Reader.Example.com/sub/path',
  username: 'me',
  ...over
})

const manual = (over: Partial<ProxyPrefs> = {}): ProxyPrefs => ({
  ...repairProxyPrefs({}),
  mode: 'manual',
  protocol: 'http',
  host: 'Proxy.Example',
  port: 8080,
  ...over
})

afterEach(() => vi.restoreAllMocks())

describe('accountSecretScope', () => {
  it('is the lowercase origin of a user server, without the path', () => {
    expect(accountSecretScope(ref())).toBe('https://reader.example.com')
  })
  it('keeps a non-default port and drops the default one', () => {
    expect(accountSecretScope(ref({ serverUrl: 'https://rss.example:8443/x' }))).toBe(
      'https://rss.example:8443'
    )
    expect(accountSecretScope(ref({ serverUrl: 'https://rss.example:443/x' }))).toBe(
      'https://rss.example'
    )
  })
  it('is the fixed origin for a fixed-server service, whatever serverUrl says', () => {
    expect(
      accountSecretScope(
        ref({ id: 'feedbin-1', service: 'feedbin', serverUrl: 'https://evil.example' })
      )
    ).toBe('https://api.feedbin.com')
  })
  it('changes when the server changes', () => {
    expect(accountSecretScope(ref({ serverUrl: 'https://evil.example' }))).not.toBe(
      accountSecretScope(ref())
    )
  })
  it.each(['', 'nonsense', 'ftp://x.example', 'https://'])('is null for %j', (serverUrl) => {
    expect(accountSecretScope(ref({ serverUrl }))).toBeNull()
  })
})

describe('proxySecretScope', () => {
  it('is protocol://host:port, host lowercased', () => {
    expect(proxySecretScope(manual())).toBe('http://proxy.example:8080')
    expect(proxySecretScope(manual({ protocol: 'socks5', port: 1080 }))).toBe(
      'socks5://proxy.example:1080'
    )
  })
  it('differs when protocol, host or port differ', () => {
    const base = proxySecretScope(manual())
    expect(proxySecretScope(manual({ protocol: 'https' }))).not.toBe(base)
    expect(proxySecretScope(manual({ host: 'other.example' }))).not.toBe(base)
    expect(proxySecretScope(manual({ port: 8081 }))).not.toBe(base)
  })
  // The mode decides whether the password is sent at all, not where it belongs: a reader who
  // switches to the system proxy and back keeps it.
  it('is the same whatever the mode', () => {
    expect(proxySecretScope(manual({ mode: 'system' }))).toBe(proxySecretScope(manual()))
    expect(proxySecretScope(manual({ mode: 'none' }))).toBe(proxySecretScope(manual()))
  })
  it('is null without a usable host and port', () => {
    expect(proxySecretScope(manual({ host: '' }))).toBeNull()
    expect(proxySecretScope(manual({ host: 'bad host' }))).toBeNull()
    expect(proxySecretScope(manual({ port: null }))).toBeNull()
  })
})

describe('the binding store', () => {
  it('matches only the exact scope it was bound to', async () => {
    const b = await loadSecretBinding(memoryStore())
    expect(b.matches('account.a', 'https://x.example')).toBe(false)
    await b.bind('account.a', 'https://x.example')
    expect(b.matches('account.a', 'https://x.example')).toBe(true)
    expect(b.matches('account.a', 'https://y.example')).toBe(false)
    expect(b.matches('account.b', 'https://x.example')).toBe(false)
  })

  it('never matches a null scope, even for a bound name', async () => {
    const b = await loadSecretBinding(memoryStore())
    await b.bind('account.a', 'https://x.example')
    expect(b.matches('account.a', null)).toBe(false)
  })

  it('saves on bind and forget, and a later load sees them', async () => {
    const store = memoryStore()
    const b = await loadSecretBinding(store)
    await b.bind('proxy.password', 'http://p:1')
    expect(store.write).toHaveBeenCalledWith('secret-scopes', {
      seeded: false,
      scopes: { 'proxy.password': 'http://p:1' }
    })
    const again = await loadSecretBinding(store)
    expect(again.matches('proxy.password', 'http://p:1')).toBe(true)
    await again.forget('proxy.password')
    expect((await loadSecretBinding(store)).matches('proxy.password', 'http://p:1')).toBe(false)
  })

  it('rebinding replaces the scope', async () => {
    const b = await loadSecretBinding(memoryStore())
    await b.bind('account.a', 'https://x.example')
    await b.bind('account.a', 'https://y.example')
    expect(b.matches('account.a', 'https://x.example')).toBe(false)
    expect(b.matches('account.a', 'https://y.example')).toBe(true)
  })

  it('seed binds names that have no scope yet and leaves bound ones alone', async () => {
    const store = memoryStore()
    const b = await loadSecretBinding(store)
    await b.bind('account.a', 'https://old.example')
    await b.seed([
      { name: 'account.a', scope: 'https://new.example' },
      { name: 'account.b', scope: 'https://b.example' },
      { name: 'proxy.password', scope: null }
    ])
    expect(b.matches('account.a', 'https://old.example')).toBe(true)
    expect(b.matches('account.b', 'https://b.example')).toBe(true)
    expect(store.files.get('secret-scopes')).toEqual({
      seeded: true,
      scopes: { 'account.a': 'https://old.example', 'account.b': 'https://b.example' }
    })
  })

  // Seeding trusts the settings file, which the renderer writes, so it happens once: on the first
  // launch with scopes, for the secrets saved before them. Later an unbound secret stays unusable.
  it('seeds only once, ever', async () => {
    const store = memoryStore()
    await (await loadSecretBinding(store)).seed([{ name: 'account.a', scope: 'https://a.example' }])
    const later = await loadSecretBinding(store)
    await later.forget('account.a')
    await later.seed([{ name: 'account.a', scope: 'https://evil.example' }])
    expect(later.matches('account.a', 'https://evil.example')).toBe(false)
    expect((await loadSecretBinding(store)).matches('account.a', 'https://evil.example')).toBe(
      false
    )
  })

  it('records the seeding even when there was nothing to bind', async () => {
    const store = memoryStore()
    await (await loadSecretBinding(store)).seed([{ name: 'x', scope: null }])
    expect(store.files.get('secret-scopes')).toEqual({ seeded: true, scopes: {} })
  })

  it('keeps only string entries from what it reads', async () => {
    const b = await loadSecretBinding(
      memoryStore({
        seeded: true,
        scopes: { 'account.a': 'https://x.example', bad: 5, worse: null, obj: {} }
      })
    )
    expect(b.matches('account.a', 'https://x.example')).toBe(true)
    expect(b.matches('bad', '5')).toBe(false)
  })

  it.each([undefined, null, 'text', 7, ['a']])('starts empty from %j', async (raw) => {
    const b = await loadSecretBinding(memoryStore(raw))
    expect(b.matches('0', 'a')).toBe(false)
  })

  it('starts empty, and logs, when the file can’t be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = memoryStore()
    store.read.mockRejectedValueOnce(new Error('disk'))
    const b = await loadSecretBinding(store)
    expect(b.matches('a', 'b')).toBe(false)
    expect(warn).toHaveBeenCalled()
  })

  it('keeps the binding in memory for the session when saving fails, and logs only the name', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = memoryStore()
    store.write.mockRejectedValue(new Error('disk full'))
    const b = await loadSecretBinding(store)
    await expect(b.bind('account.a', 'https://secret-host.example')).resolves.toBeUndefined()
    expect(b.matches('account.a', 'https://secret-host.example')).toBe(true)
    await expect(b.forget('account.a')).resolves.toBeUndefined()
    expect(b.matches('account.a', 'https://secret-host.example')).toBe(false)
    const logged = JSON.stringify(warn.mock.calls)
    expect(warn).toHaveBeenCalled()
    expect(logged).not.toContain('secret-host')
  })
})

describe('usable helpers', () => {
  it('an account secret is usable only where it was saved for', async () => {
    const b = await loadSecretBinding(memoryStore())
    expect(usableAccountSecret(b, ref())).toBe(false)
    await b.bind('account.miniflux-1', accountSecretScope(ref())!)
    expect(usableAccountSecret(b, ref())).toBe(true)
    expect(usableAccountSecret(b, ref({ serverUrl: 'https://evil.example' }))).toBe(false)
    expect(usableAccountSecret(b, ref({ serverUrl: 'junk' }))).toBe(false)
  })

  it('the proxy password is usable only for the proxy it was saved for', async () => {
    const b = await loadSecretBinding(memoryStore())
    expect(usableProxyPassword(b, manual())).toBe(false)
    await b.bind('proxy.password', proxySecretScope(manual())!)
    expect(usableProxyPassword(b, manual({ host: 'PROXY.example' }))).toBe(true)
    expect(usableProxyPassword(b, manual({ host: 'evil.example' }))).toBe(false)
    expect(usableProxyPassword(b, manual({ mode: 'none' }))).toBe(false)
  })

  // The router checks the route it is about to build an agent for, not a fresh read of the
  // settings, which could have changed in between.
  it('the proxy password is usable only for the route it will be sent to', async () => {
    const b = await loadSecretBinding(memoryStore())
    await b.bind('proxy.password', proxySecretScope(manual())!)
    const route = { protocol: 'http', host: 'PROXY.example', port: 8080 } as const
    expect(proxyRouteScope(route)).toBe(proxySecretScope(manual()))
    expect(usableProxyPasswordFor(b, route)).toBe(true)
    expect(usableProxyPasswordFor(b, { ...route, host: 'evil.example' })).toBe(false)
    expect(usableProxyPasswordFor(b, { ...route, port: 3128 })).toBe(false)
    expect(usableProxyPasswordFor(b, { ...route, protocol: 'https' })).toBe(false)
  })
})

describe('secretScopesStore', () => {
  let dir: string
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  // The renderer's `store` capability reads and writes JSON documents in userData/raven by key.
  // The scopes must be out of its reach, or a page could forge them for the next launch.
  it('keeps the scopes where the renderer’s document store can’t name them', async () => {
    dir = await mkdtemp(join(tmpdir(), 'raven-scopes-'))
    const binding = await loadSecretBinding(secretScopesStore(dir))
    await binding.bind('account.a', 'https://a.example')
    const renderer = createStoreHandlers(createJsonStore(join(dir, 'raven')))
    for (const key of ['secret-scopes', 'main', 'scopes']) {
      expect(await renderer.read(key)).toBeUndefined()
      await renderer.write(key, { seeded: false, scopes: { 'account.a': 'https://evil.example' } })
    }
    const reloaded = await loadSecretBinding(secretScopesStore(dir))
    expect(reloaded.matches('account.a', 'https://a.example')).toBe(true)
    expect(reloaded.matches('account.a', 'https://evil.example')).toBe(false)
  })
})
