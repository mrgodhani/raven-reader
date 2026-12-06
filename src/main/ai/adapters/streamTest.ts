// Test helper for the adapters: plays server-sent-event text through the real parser and an
// adapter, cut at a given position, and folds the steps. Not shipped: only tests import it.
import { parseSse } from '../sse'
import type { CodedError } from '../../../shared/errors'
import type { ProviderAdapter, StreamStep } from './types'

export interface Played {
  text: string
  end: { truncated: boolean } | null
  error: CodedError | null
}

const enc = new TextEncoder()

export async function play(
  adapter: ProviderAdapter,
  stream: string,
  splitAt?: number
): Promise<Played> {
  const bytes = enc.encode(stream)
  const parts = splitAt === undefined ? [bytes] : [bytes.slice(0, splitAt), bytes.slice(splitAt)]
  async function* source(): AsyncGenerator<Uint8Array> {
    for (const p of parts) yield p
  }
  const out: Played = { text: '', end: null, error: null }
  for await (const event of parseSse(source())) {
    const output = adapter.parseEvent(event)
    const steps: readonly StreamStep[] = Array.isArray(output)
      ? (output as readonly StreamStep[])
      : [output as StreamStep]
    for (const step of steps) {
      if (step.type === 'text') out.text += step.text
      else if (step.type === 'end') {
        out.end = { truncated: step.truncated === true }
        return out
      } else if (step.type === 'error') {
        out.error = step.error
        return out
      }
    }
  }
  return out
}

/** The result must be the same wherever the bytes are cut. */
export async function playEverySplit(adapter: ProviderAdapter, stream: string): Promise<Played[]> {
  const total = enc.encode(stream).length
  const results: Played[] = []
  for (let i = 0; i <= total; i += 1) results.push(await play(adapter, stream, i))
  return results
}
