// @vitest-environment node
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  createParserSession,
  transportFor,
  type Channel,
  type ParserTransport,
  type WorkerResult
} from './parser'
import type { ParsedFeedData } from '../../shared/refreshRun'

const feed: ParsedFeedData = { siteUrl: 'https://a.example/', kind: 'article', items: [] }

afterEach(() => vi.useRealTimers())

function fakeTransport(parse?: ParserTransport['parse']): ParserTransport & {
  destroy: Mock<() => void>
} {
  return { parse: parse ?? (async () => feed), destroy: vi.fn<() => void>() }
}

describe('parser session', () => {
  it('opens the worker once, on first use, however many parses follow', async () => {
    const open = vi.fn(async () => fakeTransport())
    const session = createParserSession(open)
    expect(open).not.toHaveBeenCalled()
    await Promise.all([session.parse('a', 'u'), session.parse('b', 'u'), session.parse('c', 'u')])
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('destroys the worker on close, and opens a fresh one for the next use', async () => {
    const transports: ReturnType<typeof fakeTransport>[] = []
    const session = createParserSession(async () => {
      const t = fakeTransport()
      transports.push(t)
      return t
    })
    await session.parse('a', 'u')
    session.close()
    session.close()
    expect(transports[0].destroy).toHaveBeenCalledTimes(1)
    await session.parse('a', 'u')
    expect(transports).toHaveLength(2)
  })

  it('close with nothing open does nothing', () => {
    const open = vi.fn(async () => fakeTransport())
    createParserSession(open).close()
    expect(open).not.toHaveBeenCalled()
  })

  it('a parse that never answers times out, throws, and the stuck worker is destroyed', async () => {
    vi.useFakeTimers()
    const stuck = fakeTransport(() => new Promise(() => {}))
    const fresh = fakeTransport()
    const queue = [stuck, fresh]
    const session = createParserSession(async () => queue.shift()!, { timeoutMs: 1000 })
    const result = session.parse('a', 'u')
    const settled = expect(result).rejects.toThrow(/timed out/i)
    await vi.advanceTimersByTimeAsync(1001)
    await settled
    expect(stuck.destroy).toHaveBeenCalledTimes(1)
    await expect(session.parse('a', 'u')).resolves.toEqual(feed)
  })

  it('a failed open throws, and the next parse tries again', async () => {
    let attempts = 0
    const session = createParserSession(async () => {
      if (attempts++ === 0) throw new Error('no window')
      return fakeTransport()
    })
    await expect(session.parse('a', 'u')).rejects.toThrow('no window')
    await expect(session.parse('a', 'u')).resolves.toEqual(feed)
  })

  it('refuses a body larger than the limit without sending it', async () => {
    const t = fakeTransport()
    const parse = vi.spyOn(t, 'parse')
    const session = createParserSession(async () => t, { maxChars: 10 })
    await expect(session.parse('x'.repeat(11), 'u')).rejects.toThrow(/too large/i)
    expect(parse).not.toHaveBeenCalled()
  })
})

describe('channel transport', () => {
  function fakeChannel(): Channel & {
    sent: { id: number; text: string; url: string }[]
    emit(r: WorkerResult): void
    destroyed: boolean
  } {
    let listener: (r: WorkerResult) => void = () => {}
    const ch = {
      sent: [] as { id: number; text: string; url: string }[],
      destroyed: false,
      post(msg: { id: number; text: string; url: string }) {
        ch.sent.push(msg)
      },
      onResult(cb: (r: WorkerResult) => void) {
        listener = cb
      },
      emit: (r: WorkerResult) => listener(r),
      destroy() {
        ch.destroyed = true
      }
    }
    return ch
  }

  it('matches each answer to its own request, whatever order they arrive in', async () => {
    const ch = fakeChannel()
    const t = transportFor(ch)
    const a = t.parse('A', 'https://a.example')
    const b = t.parse('B', 'https://b.example')
    const [first, second] = ch.sent
    ch.emit({ id: second.id, result: { ...feed, siteUrl: 'https://b.example/' } })
    ch.emit({ id: first.id, result: feed })
    expect(await a).toEqual(feed)
    expect((await b)?.siteUrl).toBe('https://b.example/')
    expect(ch.sent.map((m) => m.text)).toEqual(['A', 'B'])
  })

  it('resolves null when the worker says the text is not a feed', async () => {
    const ch = fakeChannel()
    const p = transportFor(ch).parse('x', 'u')
    ch.emit({ id: ch.sent[0].id, result: null })
    expect(await p).toBeNull()
  })

  it('rejects when the worker reports an error, and ignores answers nobody asked for', async () => {
    const ch = fakeChannel()
    const p = transportFor(ch).parse('x', 'u')
    ch.emit({ id: 999, result: feed })
    ch.emit({ id: ch.sent[0].id, error: 'parser crashed' })
    await expect(p).rejects.toThrow('parser crashed')
  })

  it('destroying it rejects whatever was waiting', async () => {
    const ch = fakeChannel()
    const t = transportFor(ch)
    const p = t.parse('x', 'u')
    t.destroy()
    await expect(p).rejects.toThrow(/closed/i)
    expect(ch.destroyed).toBe(true)
    await expect(t.parse('y', 'u')).rejects.toThrow(/closed/i)
  })

  it('refuses an answer whose shape is not a parsed feed', async () => {
    const ch = fakeChannel()
    const p = transportFor(ch).parse('x', 'u')
    ch.emit({ id: ch.sent[0].id, result: { siteUrl: 5, kind: 'nope', items: 'x' } as never })
    await expect(p).rejects.toThrow(/invalid/i)
  })
})
