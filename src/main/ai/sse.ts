// A server-sent-event parser over a byte stream, following the WHATWG rules Raven needs: LF, CR
// and CRLF line ends, comment lines, a multi-line data field, and a last event with no blank line.
import type { SseEvent } from './adapters/types'

export async function* parseSse(source: AsyncIterable<Uint8Array>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder('utf-8')
  let pending = ''
  let first = true
  let event: string | undefined
  let data: string[] = []

  const dispatch = (): SseEvent | null => {
    const name = event
    const lines = data
    event = undefined
    data = []
    if (lines.length === 0) return null
    return name === undefined ? { data: lines.join('\n') } : { event: name, data: lines.join('\n') }
  }

  // Handles one complete line; returns an event when a blank line closes one.
  const line = (text: string): SseEvent | null => {
    if (text === '') return dispatch()
    if (text.startsWith(':')) return null
    const colon = text.indexOf(':')
    const field = colon === -1 ? text : text.slice(0, colon)
    let value = colon === -1 ? '' : text.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') data.push(value)
    else if (field === 'event') event = value
    return null
  }

  function* drain(final: boolean): Generator<SseEvent> {
    for (;;) {
      const match = /\r\n|\n|\r/.exec(pending)
      if (!match) return
      // A CR at the very end might be the first half of a CRLF: wait for the next chunk.
      if (match[0] === '\r' && match.index === pending.length - 1 && !final) return
      const out = line(pending.slice(0, match.index))
      pending = pending.slice(match.index + match[0].length)
      if (out) yield out
    }
  }

  for await (const chunk of source) {
    let text = decoder.decode(chunk, { stream: true })
    if (first && text.length > 0) {
      if (text.startsWith('﻿')) text = text.slice(1)
      first = false
    }
    pending += text
    yield* drain(false)
  }
  pending += decoder.decode()
  yield* drain(true)
  if (pending !== '') {
    const out = line(pending)
    pending = ''
    if (out) yield out
  }
  const last = dispatch()
  if (last) yield last
}
