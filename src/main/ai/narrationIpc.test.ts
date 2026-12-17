// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NarrationEvent } from '../../shared/ai/narration'
import type { AiResult } from '../../shared/ai/types'
import { channelOf } from '../../shared/bridge/declare'
import { narration } from '../../shared/bridge/capabilities'
import { registerCapability } from '../bridge/register'
import type { NarrationService } from './narration/service'
import {
  createNarrationHandlers,
  plainNarrationEvent,
  type NarrationCacheInfo
} from './narrationIpc'

const SENTINEL = 'AIzaSECRET-sentinel-0123456789'

function fakeService(reply: AiResult<{ id: string }> = { ok: true, id: 'n-1' }) {
  return {
    start: vi.fn((args: unknown) => {
      void args
      return reply
    }),
    cancel: vi.fn((id: string) => void id),
    cancelAll: vi.fn()
  } satisfies NarrationService
}

function fakeCache(size: () => Promise<number> = async () => 0, clear = size) {
  return { size: vi.fn(size), clear: vi.fn(clear) } satisfies NarrationCacheInfo
}

let warn: ReturnType<typeof vi.spyOn>
let error: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  error = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})
const logged = (): string => JSON.stringify([warn.mock.calls, error.mock.calls])

describe('createNarrationHandlers', () => {
  it('has exactly the declared calls and registers on the derived channels', () => {
    const handlers = createNarrationHandlers(fakeService(), fakeCache())
    expect(Object.keys(handlers).sort()).toEqual(['cacheInfo', 'cancel', 'clearCache', 'start'])
    const channels: string[] = []
    registerCapability({ handle: (ch) => void channels.push(ch) }, narration, handlers)
    expect(channels.sort()).toEqual([
      'narration:cacheInfo',
      'narration:cancel',
      'narration:clearCache',
      'narration:start'
    ])
    expect(channelOf(narration, 'onEvent')).toBe('narration:event')
  })

  describe('start', () => {
    it('passes rebuilt arguments to the service and rebuilds its reply', async () => {
      const service = fakeService({ ok: true, id: 'n-1', extra: SENTINEL } as never)
      const h = createNarrationHandlers(service, fakeCache())
      const reply = await h.start({ articleId: 'a1', text: 'full', key: SENTINEL })
      expect(service.start).toHaveBeenCalledExactlyOnceWith({ articleId: 'a1', text: 'full' })
      const sent = service.start.mock.calls[0][0] as object
      expect(Object.keys(sent)).toEqual(['articleId', 'text'])
      expect(reply).toStrictEqual({ ok: true, id: 'n-1' })
      expect(Object.keys(reply)).toEqual(['ok', 'id'])
    })

    it('drops a __proto__ key and keeps a plain prototype', async () => {
      const service = fakeService()
      const h = createNarrationHandlers(service, fakeCache())
      const hostile = JSON.parse(
        `{"__proto__":{"polluted":"${SENTINEL}"},"articleId":"a1","text":"feed"}`
      ) as unknown
      expect(await h.start(hostile)).toStrictEqual({ ok: true, id: 'n-1' })
      const sent = service.start.mock.calls[0][0] as Record<string, unknown>
      expect(Object.getPrototypeOf(sent)).toBe(Object.prototype)
      expect(sent).toStrictEqual({ articleId: 'a1', text: 'feed' })
      expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    })

    it.each([
      ['null', null],
      ['undefined', undefined],
      ['a number', 42],
      ['a string', SENTINEL],
      ['an array', [{ articleId: 'a1', text: 'feed' }]],
      ['a bad text', { articleId: 'a1', text: SENTINEL }],
      ['a numeric id', { articleId: 7, text: 'feed' }],
      ['an empty id', { articleId: '', text: 'feed' }],
      ['a huge id', { articleId: SENTINEL.repeat(10_000), text: 'feed' }]
    ])('refuses %s with check-failed, echoing nothing', async (_, args) => {
      const service = fakeService()
      const reply = await createNarrationHandlers(service, fakeCache()).start(args)
      expect(reply).toStrictEqual({ ok: false, error: { code: 'check-failed' } })
      expect(service.start).not.toHaveBeenCalled()
      expect(JSON.stringify(reply)).not.toContain(SENTINEL)
    })

    it('rebuilds a refusal from the service to its code only', async () => {
      const service = fakeService({
        ok: false,
        error: { code: 'ai-off', message: SENTINEL }
      } as never)
      const reply = await createNarrationHandlers(service, fakeCache()).start({
        articleId: 'a1',
        text: 'feed'
      })
      expect(reply).toStrictEqual({ ok: false, error: { code: 'ai-off' } })
    })

    it('keeps the status of an http refusal', async () => {
      const service = fakeService({ ok: false, error: { code: 'http', status: 503 } })
      const reply = await createNarrationHandlers(service, fakeCache()).start({
        articleId: 'a1',
        text: 'feed'
      })
      expect(reply).toStrictEqual({ ok: false, error: { code: 'http', status: 503 } })
    })

    it('answers check-failed when the service throws, and logs no message', async () => {
      const service = fakeService()
      service.start.mockImplementation(() => {
        throw new Error(SENTINEL)
      })
      const reply = await createNarrationHandlers(service, fakeCache()).start({
        articleId: 'a1',
        text: 'feed'
      })
      expect(reply).toStrictEqual({ ok: false, error: { code: 'check-failed' } })
      expect(logged()).not.toContain(SENTINEL)
    })

    it('answers check-failed for a service reply with an unusable id', async () => {
      const service = fakeService({ ok: true, id: 7 } as never)
      const reply = await createNarrationHandlers(service, fakeCache()).start({
        articleId: 'a1',
        text: 'feed'
      })
      expect(reply).toStrictEqual({ ok: false, error: { code: 'check-failed' } })
    })
  })

  describe('cancel', () => {
    it('cancels a string id', async () => {
      const service = fakeService()
      await createNarrationHandlers(service, fakeCache()).cancel('n-1')
      expect(service.cancel).toHaveBeenCalledExactlyOnceWith('n-1')
    })

    it.each([
      ['null', null],
      ['a number', 1],
      ['an object', { id: 'n-1' }],
      ['an id over 100 characters', 'x'.repeat(101)]
    ])('ignores %s', async (_, id) => {
      const service = fakeService()
      await expect(createNarrationHandlers(service, fakeCache()).cancel(id)).resolves.toBe(
        undefined
      )
      expect(service.cancel).not.toHaveBeenCalled()
    })

    it('accepts an id of exactly 100 characters', async () => {
      const service = fakeService()
      await createNarrationHandlers(service, fakeCache()).cancel('x'.repeat(100))
      expect(service.cancel).toHaveBeenCalledOnce()
    })
  })

  describe('cacheInfo and clearCache', () => {
    it('answers the byte counts, ignoring any arguments', async () => {
      const cache = fakeCache(
        async () => 2048,
        async () => 1024
      )
      const h = createNarrationHandlers(fakeService(), cache)
      const info = await h.cacheInfo()
      const cleared = await h.clearCache()
      expect(info).toStrictEqual({ bytes: 2048 })
      expect(Object.keys(info)).toEqual(['bytes'])
      expect(cleared).toStrictEqual({ freed: 1024 })
      expect(Object.keys(cleared)).toEqual(['freed'])
    })

    it.each([
      ['NaN', NaN],
      ['Infinity', Infinity],
      ['a negative', -5],
      ['a string', '12' as unknown as number],
      ['null', null as unknown as number]
    ])('answers 0 for %s', async (_, value) => {
      const h = createNarrationHandlers(
        fakeService(),
        fakeCache(async () => value)
      )
      expect(await h.cacheInfo()).toStrictEqual({ bytes: 0 })
      expect(await h.clearCache()).toStrictEqual({ freed: 0 })
    })

    it('floors a fractional count', async () => {
      const h = createNarrationHandlers(
        fakeService(),
        fakeCache(async () => 10.7)
      )
      expect(await h.cacheInfo()).toStrictEqual({ bytes: 10 })
    })

    it('answers 0 when the cache fails, and logs only the error code', async () => {
      const failure = Object.assign(new Error(`EACCES: open '/Users/${SENTINEL}/narration'`), {
        code: 'EACCES',
        path: `/Users/${SENTINEL}/narration`
      })
      const h = createNarrationHandlers(
        fakeService(),
        fakeCache(async () => {
          throw failure
        })
      )
      expect(await h.cacheInfo()).toStrictEqual({ bytes: 0 })
      expect(await h.clearCache()).toStrictEqual({ freed: 0 })
      expect(warn).toHaveBeenCalledTimes(2)
      expect(logged()).toContain('EACCES')
      expect(logged()).not.toContain(SENTINEL)
    })

    it('logs an error with no code by its name', async () => {
      const h = createNarrationHandlers(
        fakeService(),
        fakeCache(async () => {
          throw new TypeError(SENTINEL)
        })
      )
      expect(await h.cacheInfo()).toStrictEqual({ bytes: 0 })
      expect(logged()).toContain('TypeError')
      expect(logged()).not.toContain(SENTINEL)
    })
  })
})

describe('plainNarrationEvent', () => {
  const failed = (id: string): NarrationEvent => ({
    id,
    type: 'error',
    error: { code: 'check-failed' }
  })

  it('rebuilds a meta event from known fields', () => {
    const out = plainNarrationEvent({
      id: 'n-1',
      type: 'meta',
      provider: 'gemini',
      model: 'gemini-3.8-flash-tts',
      voice: 'Kore',
      chunks: 3,
      truncated: false,
      key: SENTINEL
    } as NarrationEvent)
    expect(out).toStrictEqual({
      id: 'n-1',
      type: 'meta',
      provider: 'gemini',
      model: 'gemini-3.8-flash-tts',
      voice: 'Kore',
      chunks: 3,
      truncated: false
    })
    expect(Object.keys(out)).toEqual([
      'id',
      'type',
      'provider',
      'model',
      'voice',
      'chunks',
      'truncated'
    ])
  })

  it.each([
    ['an unknown provider', { provider: 'acme' }],
    ['a negative count', { chunks: -1 }],
    ['a fractional count', { chunks: 1.5 }],
    ['a string truncated', { truncated: 'no' }],
    ['a huge model', { model: SENTINEL.repeat(100) }],
    ['a numeric voice', { voice: 3 }]
  ])('turns a meta event with %s into an error', (_, change) => {
    const out = plainNarrationEvent({
      id: 'n-1',
      type: 'meta',
      provider: 'gemini',
      model: 'm',
      voice: 'Kore',
      chunks: 1,
      truncated: false,
      ...change
    } as NarrationEvent)
    expect(out).toStrictEqual(failed('n-1'))
  })

  it('rebuilds a chunk with a fresh Uint8Array copy', () => {
    const audio = Buffer.from([1, 2, 3, 4])
    const out = plainNarrationEvent({ id: 'n-1', type: 'chunk', index: 0, audio, seconds: 1.25 })
    expect(out).toStrictEqual({
      id: 'n-1',
      type: 'chunk',
      index: 0,
      audio: new Uint8Array([1, 2, 3, 4]),
      seconds: 1.25
    })
    expect(Object.keys(out)).toEqual(['id', 'type', 'index', 'audio', 'seconds'])
    if (out.type !== 'chunk') throw new Error('not a chunk')
    expect(out.audio).not.toBe(audio)
    expect(out.audio.buffer).not.toBe(audio.buffer)
    expect(Object.getPrototypeOf(out.audio)).toBe(Uint8Array.prototype)
    audio[0] = 99
    expect(out.audio[0]).toBe(1)
  })

  it('copies only the viewed bytes of a chunk', () => {
    const backing = new Uint8Array([9, 9, 1, 2, 9])
    const out = plainNarrationEvent({
      id: 'n-1',
      type: 'chunk',
      index: 2,
      audio: backing.subarray(2, 4),
      seconds: 0
    })
    if (out.type !== 'chunk') throw new Error('not a chunk')
    expect([...out.audio]).toEqual([1, 2])
    expect(out.audio.buffer.byteLength).toBe(2)
  })

  it('drops extra fields from a poisoned chunk', () => {
    const audio = Object.assign(new Uint8Array([5]), { note: SENTINEL })
    const out = plainNarrationEvent({
      id: 'n-1',
      type: 'chunk',
      index: 1,
      audio,
      seconds: 2,
      text: SENTINEL,
      key: SENTINEL
    } as NarrationEvent)
    expect(Object.keys(out)).toEqual(['id', 'type', 'index', 'audio', 'seconds'])
    expect(JSON.stringify(out)).not.toContain(SENTINEL)
    if (out.type !== 'chunk') throw new Error('not a chunk')
    expect(Object.keys(out.audio)).toEqual(['0'])
  })

  it.each([
    ['audio as an array', { audio: [1, 2, 3] }],
    ['audio as a string', { audio: SENTINEL }],
    ['audio as an ArrayBuffer', { audio: new ArrayBuffer(4) }],
    ['audio as another typed array', { audio: new Uint16Array(2) }],
    ['a NaN length', { seconds: NaN }],
    ['an infinite length', { seconds: Infinity }],
    ['a negative length', { seconds: -1 }],
    ['a string length', { seconds: '1' }],
    ['a negative index', { index: -1 }],
    ['a fractional index', { index: 0.5 }],
    ['a string index', { index: '0' }]
  ])('turns a chunk with %s into an error', (_, change) => {
    const out = plainNarrationEvent({
      id: 'n-1',
      type: 'chunk',
      index: 0,
      audio: new Uint8Array([1]),
      seconds: 1,
      ...change
    } as NarrationEvent)
    expect(out).toStrictEqual(failed('n-1'))
    expect(JSON.stringify(out)).not.toContain(SENTINEL)
  })

  it('rebuilds a done event', () => {
    const out = plainNarrationEvent({ id: 'n-1', type: 'done', extra: SENTINEL } as NarrationEvent)
    expect(out).toStrictEqual({ id: 'n-1', type: 'done' })
  })

  it('rebuilds an error to its code, with a valid index', () => {
    const out = plainNarrationEvent({
      id: 'n-1',
      type: 'error',
      error: { code: 'ai-quota', message: SENTINEL, status: 429 },
      index: 2,
      key: SENTINEL
    } as unknown as NarrationEvent)
    expect(out).toStrictEqual({ id: 'n-1', type: 'error', error: { code: 'ai-quota' }, index: 2 })
    expect(Object.keys(out)).toEqual(['id', 'type', 'error', 'index'])
  })

  it('keeps the status of an http error and leaves out a missing or bad index', () => {
    expect(
      plainNarrationEvent({ id: 'n-1', type: 'error', error: { code: 'http', status: 500 } })
    ).toStrictEqual({ id: 'n-1', type: 'error', error: { code: 'http', status: 500 } })
    expect(
      plainNarrationEvent({
        id: 'n-1',
        type: 'error',
        error: { code: 'timeout' },
        index: -3
      })
    ).toStrictEqual({ id: 'n-1', type: 'error', error: { code: 'timeout' } })
  })

  it.each([
    ['an unknown code', { code: SENTINEL }],
    ['http without a status', { code: 'http' }],
    ['http with a bad status', { code: 'http', status: 9999 }],
    ['a string', SENTINEL],
    ['null', null]
  ])('turns an error with %s into check-failed', (_, err) => {
    const out = plainNarrationEvent({ id: 'n-1', type: 'error', error: err } as NarrationEvent)
    expect(out).toStrictEqual(failed('n-1'))
  })

  it.each([
    ['null', null],
    ['a string', SENTINEL],
    ['an unknown type', { id: 'n-1', type: SENTINEL }],
    ['no type', { id: 'n-1' }]
  ])('answers a safe error for %s', (_, value) => {
    const out = plainNarrationEvent(value as NarrationEvent)
    expect(out.type).toBe('error')
    expect(JSON.stringify(out)).not.toContain(SENTINEL)
  })

  it.each([
    ['a numeric id', 7],
    ['an empty id', ''],
    ['an id over 100 characters', SENTINEL.repeat(10)]
  ])('answers an error with an empty id for %s', (_, id) => {
    const out = plainNarrationEvent({ id, type: 'done' } as NarrationEvent)
    expect(out).toStrictEqual(failed(''))
  })

  it('answers a safe error when reading a field throws', () => {
    const hostile = {
      id: 'n-1',
      get type(): string {
        throw new Error(SENTINEL)
      }
    }
    expect(plainNarrationEvent(hostile as unknown as NarrationEvent)).toStrictEqual(failed(''))
  })

  it('survives a structured clone the way Electron sends it', () => {
    const out = plainNarrationEvent({
      id: 'n-1',
      type: 'chunk',
      index: 0,
      audio: Buffer.from([7, 8]),
      seconds: 0.5
    })
    expect(structuredClone(out)).toStrictEqual(out)
  })
})
