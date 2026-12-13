import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { mirrorSetting, type MirroredSetting } from './mirrorSetting'

const live: MirroredSetting[] = []
function mirror<T>(options: Parameters<typeof mirrorSetting<T>>[0]): MirroredSetting {
  const m = mirrorSetting(options)
  live.push(m)
  return m
}

describe('mirrorSetting', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    live.splice(0).forEach((m) => m.stop())
    errorSpy.mockRestore()
  })

  it('sends once on creation, with a plain copy that structuredClone accepts', () => {
    const state = reactive({ host: 'a', nested: { port: 1 } })
    const send = vi.fn()
    mirror({ label: 'x', source: () => state, send })
    expect(send).toHaveBeenCalledTimes(1)
    const sent = send.mock.calls[0][0]
    expect(sent).toEqual({ host: 'a', nested: { port: 1 } })
    expect(sent).not.toBe(state)
    expect(() => structuredClone(sent)).not.toThrow()
  })

  it('sends a fresh plain copy when the source changes', async () => {
    const state = reactive({ host: 'a' })
    const send = vi.fn()
    mirror({ label: 'x', source: () => state, send })
    state.host = 'b'
    await nextTick()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual({ host: 'b' })
    expect(() => structuredClone(send.mock.calls[1][0])).not.toThrow()
  })

  it('sends nothing for a same-value assignment', async () => {
    const state = reactive({ host: 'a' })
    const send = vi.fn()
    mirror({ label: 'x', source: () => state, send })
    state.host = 'a'
    await nextTick()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends twice for two changes in separate ticks', async () => {
    const state = reactive({ host: 'a' })
    const send = vi.fn()
    mirror({ label: 'x', source: () => state, send })
    state.host = 'b'
    await nextTick()
    state.host = 'a'
    await nextTick()
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('sends once with the final value for two changes in one tick', async () => {
    const state = reactive({ host: 'a' })
    const send = vi.fn()
    mirror({ label: 'x', source: () => state, send })
    state.host = 'b'
    state.host = 'c'
    await nextTick()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual({ host: 'c' })
  })

  it('logs a rejected automatic send once and never rethrows or runs after', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    const error = new Error('boom')
    const after = vi.fn()
    mirror({
      label: 'proxy settings',
      source: () => ({ a: 1 }),
      send: () => Promise.reject(error),
      after
    })
    await new Promise((r) => setTimeout(r, 10))
    process.off('unhandledRejection', onUnhandled)
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledWith('Couldn’t send the proxy settings', error)
    expect(unhandled).toEqual([])
    expect(after).not.toHaveBeenCalled()
  })

  it('logs a synchronous throw from send once and does not throw', async () => {
    const error = new Error('sync')
    const after = vi.fn()
    expect(() =>
      mirror({
        label: 'thing',
        source: () => 1,
        send: () => {
          throw error
        },
        after
      })
    ).not.toThrow()
    await Promise.resolve()
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledWith('Couldn’t send the thing', error)
    expect(after).not.toHaveBeenCalled()
  })

  it('runs after only once a send has succeeded', async () => {
    const order: string[] = []
    mirror({
      label: 'x',
      source: () => 1,
      send: async () => void order.push('send'),
      after: () => void order.push('after')
    })
    expect(order).toEqual(['send'])
    await new Promise((r) => setTimeout(r, 0))
    expect(order).toEqual(['send', 'after'])
  })

  it('logs a rejecting after with the same label and does not rethrow', async () => {
    const error = new Error('after failed')
    mirror({
      label: 'ai settings',
      source: () => 1,
      send: () => {},
      after: () => Promise.reject(error)
    })
    await new Promise((r) => setTimeout(r, 10))
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledWith('Couldn’t send the ai settings', error)
  })

  it('push() sends a plain copy now even when unchanged, then runs after', async () => {
    const state = reactive({ host: 'a' })
    const send = vi.fn()
    const after = vi.fn()
    const m = mirror({ label: 'x', source: () => state, send, after })
    await m.push()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual({ host: 'a' })
    expect(send.mock.calls[1][0]).not.toBe(state)
    expect(after).toHaveBeenCalledTimes(2)
  })

  it('push() rejects with the send error and does not log or run after', async () => {
    const state = reactive({ n: 1 })
    const error = new Error('nope')
    let fail = false
    const after = vi.fn()
    const m = mirror({
      label: 'x',
      source: () => state,
      send: () => (fail ? Promise.reject(error) : undefined),
      after
    })
    await Promise.resolve()
    after.mockClear()
    fail = true
    await expect(m.push()).rejects.toBe(error)
    expect(errorSpy).not.toHaveBeenCalled()
    expect(after).not.toHaveBeenCalled()
  })

  it('stop() ends automatic sends', async () => {
    const state = reactive({ host: 'a' })
    const send = vi.fn()
    const m = mirror({ label: 'x', source: () => state, send })
    m.stop()
    state.host = 'b'
    await nextTick()
    expect(send).toHaveBeenCalledTimes(1)
  })
})
