// Newline-delimited JSON over a byte stream, one event per line, so an Ollama stream reaches its
// parser the way server-sent events reach the others. Lines are not parsed here.
import type { SseEvent } from './adapters/types'

export async function* parseNdjson(source: AsyncIterable<Uint8Array>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder('utf-8')
  let pending = ''
  for await (const chunk of source) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) if (line.trim() !== '') yield { data: line.trim() }
  }
  pending += decoder.decode()
  if (pending.trim() !== '') yield { data: pending.trim() }
}
