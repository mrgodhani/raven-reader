import { describe, expect, it, vi } from 'vitest'
import { createMemoryBackend, createPersistence, mergeWithDefaults } from './persist'

const defaults = {
  version: 1,
  theme: 'system',
  list: { showSummary: true, showThumbnail: true },
  accounts: [] as string[],
  states: {} as Record<string, { read: boolean }>
}

describe('mergeWithDefaults', () => {
  it('returns the defaults when nothing was saved', () => {
    expect(mergeWithDefaults(defaults, undefined)).toEqual(defaults)
    expect(mergeWithDefaults(defaults, null)).toEqual(defaults)
  })

  it('falls back to defaults for corrupt input', () => {
    expect(mergeWithDefaults(defaults, 'garbage')).toEqual(defaults)
    expect(mergeWithDefaults(defaults, 42)).toEqual(defaults)
  })

  it('keeps saved values and fills keys added in a later version', () => {
    const saved = { version: 1, theme: 'dark', list: { showSummary: false } }
    expect(mergeWithDefaults(defaults, saved)).toEqual({
      ...defaults,
      theme: 'dark',
      list: { showSummary: false, showThumbnail: true }
    })
  })

  it('ignores saved values whose type does not match the default', () => {
    const saved = { theme: 3, list: { showSummary: 'yes' } }
    expect(mergeWithDefaults(defaults, saved)).toEqual(defaults)
  })

  it('keeps saved arrays and free-form records whole', () => {
    const saved = { accounts: ['a', 'b'], states: { x1: { read: true } } }
    const merged = mergeWithDefaults(defaults, saved)
    expect(merged.accounts).toEqual(['a', 'b'])
    expect(merged.states).toEqual({ x1: { read: true } })
  })

  it('drops keys the current version does not know', () => {
    const merged = mergeWithDefaults(defaults, { stale: true }) as Record<string, unknown>
    expect(merged.stale).toBeUndefined()
  })
})

describe('createPersistence', () => {
  it('loads saved state merged over defaults', async () => {
    const backend = createMemoryBackend({ settings: { theme: 'light' } })
    const p = createPersistence({ key: 'settings', defaults, backend })
    expect((await p.load()).theme).toBe('light')
  })

  it('returns defaults and reports the error when reading fails', async () => {
    const onError = vi.fn()
    const backend = {
      read: vi.fn().mockRejectedValue(new Error('disk gone')),
      write: vi.fn()
    }
    const p = createPersistence({ key: 'settings', defaults, backend, onError })
    expect(await p.load()).toEqual(defaults)
    expect(onError).toHaveBeenCalledWith(expect.any(Error))
  })

  it('debounces writes and flushes the latest value', async () => {
    vi.useFakeTimers()
    const backend = createMemoryBackend()
    const write = vi.spyOn(backend, 'write')
    const p = createPersistence({ key: 'settings', defaults, backend, debounceMs: 200 })
    p.save({ ...defaults, theme: 'dark' })
    p.save({ ...defaults, theme: 'light' })
    expect(write).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith('settings', expect.objectContaining({ theme: 'light' }))
    vi.useRealTimers()
  })

  it('writes immediately on flush', async () => {
    const backend = createMemoryBackend()
    const p = createPersistence({ key: 'settings', defaults, backend, debounceMs: 10_000 })
    p.save({ ...defaults, theme: 'dark' })
    await p.flush()
    expect(await backend.read('settings')).toEqual(expect.objectContaining({ theme: 'dark' }))
  })

  it('reports write failures instead of throwing', async () => {
    const onError = vi.fn()
    const backend = { read: vi.fn(), write: vi.fn().mockRejectedValue(new Error('read-only')) }
    const p = createPersistence({ key: 'settings', defaults, backend, onError, debounceMs: 0 })
    p.save(defaults)
    await p.flush()
    expect(onError).toHaveBeenCalledWith(expect.any(Error))
  })
})
