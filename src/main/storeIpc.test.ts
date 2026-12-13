// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createStoreHandlers } from './storeIpc'

function fakeStore() {
  return {
    read: vi.fn<(key: string) => Promise<unknown>>(async () => ({ a: 1 })),
    write: vi.fn(async () => {})
  }
}

describe('store handlers', () => {
  it('reads and writes a document by key', async () => {
    const store = fakeStore()
    const h = createStoreHandlers(store)
    expect(await h.read('settings')).toEqual({ a: 1 })
    await h.write('settings', { b: 2 })
    expect(store.read).toHaveBeenCalledWith('settings')
    expect(store.write).toHaveBeenCalledWith('settings', { b: 2 })
  })

  it.each([undefined, 5, null, {}, 'secrets'])('refuses the key %j', async (key) => {
    const store = fakeStore()
    const h = createStoreHandlers(store)
    await expect(h.read(key)).rejects.toThrow('Invalid key')
    await expect(h.write(key, {})).rejects.toThrow('Invalid key')
    expect(store.read).not.toHaveBeenCalled()
    expect(store.write).not.toHaveBeenCalled()
  })

  it('refuses a document over 50 MB with the message the renderer matches', async () => {
    const store = fakeStore()
    const h = createStoreHandlers(store)
    const big = 'x'.repeat(50 * 1024 * 1024)
    await expect(h.write('library', big)).rejects.toThrow('Document too large')
    expect(store.write).not.toHaveBeenCalled()
    await h.write('library', 'x'.repeat(50 * 1024 * 1024 - 2))
    expect(store.write).toHaveBeenCalledTimes(1)
  })

  it('checks the key before the size', async () => {
    const h = createStoreHandlers(fakeStore())
    await expect(h.write('secrets', 'x'.repeat(50 * 1024 * 1024))).rejects.toThrow('Invalid key')
  })
})
