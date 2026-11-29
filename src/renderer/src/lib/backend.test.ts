import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import type { ArticleQuery, LibraryBackend } from '@shared/types'
import { plainLibrary } from './backend'

describe('plainLibrary', () => {
  it('sends reactive arguments as plain data that can be structured-cloned', async () => {
    const seen: unknown[][] = []
    // What Electron's IPC does to arguments: it throws on a Vue Proxy.
    const call =
      (name: string) =>
      async (...args: unknown[]): Promise<never[]> => {
        structuredClone(args)
        seen.push([name, ...args])
        return []
      }
    const bridge = { page: call('page'), setRead: call('setRead') } as unknown as LibraryBackend
    const source = reactive({ kind: 'feed', id: 'f1' })
    const filter = reactive({ account: 'local', source, unreadOnly: false, query: undefined })
    await plainLibrary(bridge).page({ ...filter, limit: 5 } as unknown as ArticleQuery)
    await plainLibrary(bridge).setRead(reactive(['a', 'b']), true)
    expect(seen[0][1]).toEqual({
      account: 'local',
      source: { kind: 'feed', id: 'f1' },
      unreadOnly: false,
      limit: 5
    })
    expect(seen[1]).toEqual(['setRead', ['a', 'b'], true])
  })

  it('can be returned from a promise, as the store does', async () => {
    const bridge = { get: async () => null } as unknown as LibraryBackend
    const wrapped = await Promise.resolve(plainLibrary(bridge))
    expect(typeof wrapped.get).toBe('function')
  })

  it('returns what the bridge returns', async () => {
    const bridge = { get: async () => ({ id: 'x' }) } as unknown as LibraryBackend
    expect(await plainLibrary(bridge).get('x')).toEqual({ id: 'x' })
  })
})
