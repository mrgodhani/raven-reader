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

  describe('checks every item the worker sends, as the bridge does', () => {
    const item = {
      guid: 'g1',
      title: 'A video',
      url: 'https://vimeo.com/76979871',
      publishedAt: '2026-12-01T10:00:00Z',
      summary: 'About it',
      contentHtml: '<p>Hi</p>'
    }
    const vimeo = { kind: 'video', provider: 'vimeo', videoId: '76979871', durationSec: 12 }
    const answer = async (result: unknown): Promise<ParsedFeedData | null> => {
      const ch = fakeChannel()
      const p = transportFor(ch).parse('x', 'u')
      ch.emit({ id: ch.sent[0].id, result: result as ParsedFeedData })
      return p
    }
    const withMedia = (media: unknown): unknown => ({
      siteUrl: 'https://vimeo.com/channels/staffpicks',
      kind: 'video',
      items: [{ ...item, media }]
    })

    it.each([
      ['a vimeo id that is not digits', { ...vimeo, videoId: '1/../x' }],
      ['a vimeo id that is a number', { ...vimeo, videoId: 76979871 }],
      ['a vimeo hash that is not hex', { ...vimeo, hash: 'zz' }],
      ['a youtube id that is not text', { kind: 'video', provider: 'youtube', videoId: 42 }],
      ['an unknown provider', { kind: 'video', provider: 'dailymotion', videoId: 'x1' }]
    ])('refuses an item with %s', async (_, media) => {
      await expect(answer(withMedia(media))).rejects.toThrow('Invalid answer from the parser')
    })

    it('refuses an item that is not an item', async () => {
      const bad = { siteUrl: 'https://a.example/', kind: 'article', items: [{ guid: 7 }] }
      await expect(answer(bad)).rejects.toThrow('Invalid answer from the parser')
    })

    it('passes a valid vimeo item through, rebuilt from known fields', async () => {
      const result = await answer({
        siteUrl: 'https://vimeo.com/channels/staffpicks',
        kind: 'video',
        injected: true,
        items: [
          {
            ...item,
            sneaky: 'x',
            media: { ...vimeo, hash: 'abc123', src: 'https://evil.example', extra: 1 }
          }
        ]
      })
      expect(result).toEqual({
        siteUrl: 'https://vimeo.com/channels/staffpicks',
        kind: 'video',
        items: [{ ...item, media: { ...vimeo, hash: 'abc123' } }]
      })
    })

    it('blanks an unsafe site address rather than keeping it', async () => {
      const result = await answer({ ...feed, siteUrl: 'javascript:alert(1)' })
      expect(result).toEqual({ ...feed, siteUrl: '' })
    })
  })
})
