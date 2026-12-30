// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseNdjson } from './ndjson'

async function lines(...chunks: Uint8Array[]): Promise<string[]> {
  const out: string[] = []
  async function* source(): AsyncGenerator<Uint8Array> {
    yield* chunks
  }
  for await (const event of parseNdjson(source())) out.push(event.data)
  return out
}

describe('parseNdjson', () => {
  const text = '{"a":"héllo 日本"}\n\r\n{"b":2}\r\n{"last":true}'
  const expected = ['{"a":"héllo 日本"}', '{"b":2}', '{"last":true}']

  it('gives the same lines wherever the bytes are split', async () => {
    const bytes = new TextEncoder().encode(text)
    expect(await lines(bytes)).toEqual(expected)
    for (let i = 1; i < bytes.length; i++)
      expect(await lines(bytes.slice(0, i), bytes.slice(i))).toEqual(expected)
    expect(await lines(...[...bytes].map((b) => Uint8Array.of(b)))).toEqual(expected)
  })

  it('gives nothing for nothing', async () => {
    expect(await lines()).toEqual([])
    expect(await lines(new TextEncoder().encode('\n\n'))).toEqual([])
  })
})
