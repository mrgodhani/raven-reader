// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseSse } from './sse'
import type { SseEvent } from './adapters/types'

const enc = new TextEncoder()

async function* chunks(parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const p of parts) yield p
}

async function collect(parts: Uint8Array[]): Promise<SseEvent[]> {
  const out: SseEvent[] = []
  for await (const e of parseSse(chunks(parts))) out.push(e)
  return out
}

/** The same bytes cut into two pieces at every position, and into single bytes. */
async function everySplit(text: string): Promise<SseEvent[][]> {
  const bytes = enc.encode(text)
  const results: SseEvent[][] = []
  for (let i = 0; i <= bytes.length; i++) {
    results.push(await collect([bytes.slice(0, i), bytes.slice(i)]))
  }
  results.push(await collect([...bytes].map((b) => Uint8Array.of(b))))
  return results
}

describe('parseSse', () => {
  it('reads data events separated by blank lines', async () => {
    const events = await collect([enc.encode('data: one\n\ndata: two\n\n')])
    expect(events).toEqual([{ data: 'one' }, { data: 'two' }])
  })

  it('reads the event name', async () => {
    const events = await collect([enc.encode('event: message_stop\ndata: {}\n\n')])
    expect(events).toEqual([{ event: 'message_stop', data: '{}' }])
  })

  it('gives the same events however the bytes are split, LF and CRLF alike', async () => {
    const text = 'event: a\ndata: 1\n\n: comment\ndata: 2\ndata: 3\n\n'
    const expected = [{ event: 'a', data: '1' }, { data: '2\n3' }]
    for (const r of await everySplit(text)) expect(r).toEqual(expected)
    for (const r of await everySplit(text.replace(/\n/g, '\r\n'))) expect(r).toEqual(expected)
    for (const r of await everySplit(text.replace(/\n/g, '\r'))) expect(r).toEqual(expected)
  })

  it('does not split a multi-byte character cut between chunks', async () => {
    const text = 'data: héllo — 日本語 🙂\n\n'
    for (const r of await everySplit(text)) expect(r).toEqual([{ data: 'héllo — 日本語 🙂' }])
  })

  it('ignores comment lines, even ones that would break JSON.parse', async () => {
    const events = await collect([enc.encode(': OPENROUTER PROCESSING\n\ndata: x\n\n')])
    expect(events).toEqual([{ data: 'x' }])
  })

  it('joins several data lines with a newline', async () => {
    expect(await collect([enc.encode('data: a\ndata: b\ndata:\ndata: c\n\n')])).toEqual([
      { data: 'a\nb\n\nc' }
    ])
  })

  it('strips exactly one space after the colon', async () => {
    expect(await collect([enc.encode('data:  two spaces\ndata:none\n\n')])).toEqual([
      { data: ' two spaces\nnone' }
    ])
  })

  it('delivers a final event that has no blank line after it', async () => {
    expect(await collect([enc.encode('data: last')])).toEqual([{ data: 'last' }])
    expect(await collect([enc.encode('event: e\ndata: last\n')])).toEqual([
      { event: 'e', data: 'last' }
    ])
  })

  it('skips an event with no data and forgets its name', async () => {
    expect(await collect([enc.encode('event: ping\n\ndata: x\n\n')])).toEqual([{ data: 'x' }])
  })

  it('ignores a byte order mark and unknown fields', async () => {
    expect(await collect([enc.encode('﻿id: 4\nretry: 10\nfoo: bar\ndata: x\n\n')])).toEqual([
      { data: 'x' }
    ])
  })

  it('passes [DONE] through as data', async () => {
    expect(await collect([enc.encode('data: [DONE]\n\n')])).toEqual([{ data: '[DONE]' }])
  })

  it('ends cleanly when the stream stops in the middle of an event', async () => {
    expect(await collect([enc.encode('data: a\n\ndata: b')])).toEqual([
      { data: 'a' },
      { data: 'b' }
    ])
    expect(await collect([])).toEqual([])
  })
})
