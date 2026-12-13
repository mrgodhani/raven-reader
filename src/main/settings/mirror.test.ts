// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createSettingsMirror } from './mirror'
import { MAIN_SLICES, type MainMirroredValues } from './slices'

const initial = (): MainMirroredValues => ({
  refresh: MAIN_SLICES.refresh.defaults(),
  proxy: MAIN_SLICES.proxy.defaults(),
  updates: MAIN_SLICES.updates.defaults(),
  ai: MAIN_SLICES.ai.defaults(),
  accounts: MAIN_SLICES.accounts.defaults()
})

describe('createSettingsMirror', () => {
  it('starts from the initial values', () => {
    const start = initial()
    const mirror = createSettingsMirror(start)
    expect(mirror.get('refresh')).toEqual(start.refresh)
    expect(mirror.get('accounts')).toEqual([])
  })

  it('repairs what it stores', () => {
    const mirror = createSettingsMirror(initial())
    mirror.set('refresh', { ...MAIN_SLICES.refresh.defaults(), intervalMinutes: 0 })
    expect(mirror.get('refresh').intervalMinutes).toBe(30)
  })

  it.each([
    ['refresh', 'x', 'Invalid refresh settings'],
    ['proxy', null, 'Invalid proxy settings'],
    ['updates', [], 'Invalid update settings'],
    ['ai', 5, 'Invalid AI settings'],
    ['accounts', {}, 'Invalid accounts'],
    ['accounts', new Array(1001).fill({}), 'Invalid accounts']
  ] as const)('refuses a bad %s call and changes nothing', (key, raw, message) => {
    const mirror = createSettingsMirror(initial())
    const before = mirror.get(key)
    const listener = vi.fn()
    mirror.subscribe(key, listener)
    expect(() => mirror.set(key, raw)).toThrow(message)
    expect(mirror.get(key)).toBe(before)
    expect(listener).not.toHaveBeenCalled()
  })

  it('tells listeners the new and the previous value, in subscription order', () => {
    const mirror = createSettingsMirror(initial())
    const calls: string[] = []
    const previous = mirror.get('refresh')
    mirror.subscribe('refresh', (next, prev) => {
      calls.push('first')
      expect(prev).toBe(previous)
      expect(next).toBe(mirror.get('refresh'))
    })
    mirror.subscribe('refresh', () => calls.push('second'))
    mirror.set('refresh', { ...previous, intervalMinutes: 60 })
    expect(calls).toEqual(['first', 'second'])
  })

  it('keeps keys apart', () => {
    const mirror = createSettingsMirror(initial())
    const proxy = vi.fn()
    mirror.subscribe('proxy', proxy)
    mirror.set('refresh', MAIN_SLICES.refresh.defaults())
    expect(proxy).not.toHaveBeenCalled()
  })

  it('tells listeners on every set, even with a value equal to the current one', () => {
    // Removing a proxy password and saving one must re-apply the proxy so the router drops its
    // cached agents, so the mirror never skips an "unchanged" set.
    const mirror = createSettingsMirror(initial())
    const listener = vi.fn()
    mirror.subscribe('proxy', listener)
    const same = MAIN_SLICES.proxy.defaults()
    mirror.set('proxy', same)
    mirror.set('proxy', same)
    expect(listener).toHaveBeenCalledTimes(2)
    for (const call of listener.mock.calls) expect(call[0]).toEqual(MAIN_SLICES.proxy.defaults())
  })

  it('stops telling a listener that unsubscribed, even from inside a listener', () => {
    const mirror = createSettingsMirror(initial())
    const second = vi.fn()
    const stopFirst = mirror.subscribe('refresh', () => stopFirst())
    const stopSecond = mirror.subscribe('refresh', second)
    mirror.set('refresh', MAIN_SLICES.refresh.defaults())
    expect(second).toHaveBeenCalledTimes(1)
    stopSecond()
    mirror.set('refresh', MAIN_SLICES.refresh.defaults())
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('calls the rest when a listener throws, keeps the value and throws the first error', () => {
    const mirror = createSettingsMirror(initial())
    const first = new Error('first')
    const later = vi.fn()
    mirror.subscribe('refresh', () => {
      throw first
    })
    mirror.subscribe('refresh', () => {
      throw new Error('second')
    })
    mirror.subscribe('refresh', later)
    expect(() =>
      mirror.set('refresh', { ...MAIN_SLICES.refresh.defaults(), intervalMinutes: 60 })
    ).toThrow(first)
    expect(later).toHaveBeenCalledTimes(1)
    expect(mirror.get('refresh').intervalMinutes).toBe(60)
  })
})
