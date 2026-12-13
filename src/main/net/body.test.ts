// @vitest-environment node
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { BodyTooLarge, cappedChunks, readCapped, type BodySource } from './body'

const chunk = (n: number, fill = 1): Uint8Array => new Uint8Array(n).fill(fill)

/** A Node Readable that records how many chunks were pulled from it. */
function nodeSource(chunks: Uint8Array[]): { body: Readable; pulled: () => number } {
  let pulled = 0
  const body = new Readable({
    objectMode: true,
    read() {
      const next = chunks[pulled]
      if (next === undefined) this.push(null)
      else {
        pulled += 1
        this.push(next)
      }
    }
  })
  return { body, pulled: () => pulled }
}

/** A web ReadableStream that records pulls and cancellation. */
function webSource(chunks: Uint8Array[]): {
  body: ReadableStream<Uint8Array>
  pulled: () => number
  cancelled: () => boolean
} {
  let pulled = 0
  let cancelled = false
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const next = chunks[pulled]
        if (next === undefined) controller.close()
        else {
          pulled += 1
          controller.enqueue(next)
        }
      },
      cancel() {
        cancelled = true
      }
    },
    { highWaterMark: 0 }
  )
  return { body, pulled: () => pulled, cancelled: () => cancelled }
}

const asSource = (body: unknown): BodySource => body as BodySource

describe('BodyTooLarge', () => {
  it('is an Error with code too-large', () => {
    const err = new BodyTooLarge()
    expect(err).toBeInstanceOf(Error)
    expect(err.code).toBe('too-large')
  })
})

describe('readCapped truncate', () => {
  it('returns everything under the cap', async () => {
    const r = await readCapped(asSource(nodeSource([chunk(3), chunk(4)]).body), 10, 'truncate')
    expect(r.bytes.byteLength).toBe(7)
    expect(r.truncated).toBe(false)
  })

  it('accepts exactly the cap', async () => {
    const r = await readCapped(asSource(nodeSource([chunk(5), chunk(5)]).body), 10, 'truncate')
    expect(r.bytes.byteLength).toBe(10)
    expect(r.truncated).toBe(false)
  })

  it('slices the chunk that crosses the cap', async () => {
    const r = await readCapped(
      asSource(nodeSource([chunk(6, 1), chunk(6, 2)]).body),
      10,
      'truncate'
    )
    expect(r.truncated).toBe(true)
    expect(Array.from(r.bytes)).toEqual([1, 1, 1, 1, 1, 1, 2, 2, 2, 2])
  })

  it('truncates when the cap falls one byte into the next chunk', async () => {
    const r = await readCapped(
      asSource(nodeSource([chunk(5), chunk(5), chunk(1)]).body),
      10,
      'truncate'
    )
    expect(r.bytes.byteLength).toBe(10)
    expect(r.truncated).toBe(true)
  })

  it('handles an empty body', async () => {
    const r = await readCapped(asSource(nodeSource([]).body), 10, 'truncate')
    expect(r.bytes.byteLength).toBe(0)
    expect(r.truncated).toBe(false)
  })

  it('handles a null body', async () => {
    expect(await readCapped(null, 10, 'truncate')).toEqual({
      bytes: new Uint8Array(),
      truncated: false
    })
    expect((await readCapped(undefined, 10, 'truncate')).truncated).toBe(false)
  })

  it('destroys a Node stream and stops pulling at the cap', async () => {
    const src = nodeSource([chunk(6), chunk(6), chunk(6), chunk(6)])
    await readCapped(asSource(src.body), 10, 'truncate')
    expect(src.body.destroyed).toBe(true)
    expect(src.pulled()).toBeLessThan(4)
  })

  it('cancels a web stream at the cap', async () => {
    const src = webSource([chunk(6), chunk(6), chunk(6)])
    await readCapped(asSource(src.body), 10, 'truncate')
    expect(src.cancelled()).toBe(true)
    expect(src.pulled()).toBe(2)
  })
})

describe('readCapped fail', () => {
  it('returns everything under the cap', async () => {
    const bytes = await readCapped(asSource(nodeSource([chunk(3), chunk(4)]).body), 10, 'fail')
    expect(bytes.byteLength).toBe(7)
  })

  it('accepts exactly the cap', async () => {
    const bytes = await readCapped(asSource(nodeSource([chunk(5), chunk(5)]).body), 10, 'fail')
    expect(bytes.byteLength).toBe(10)
  })

  it('throws when a chunk crosses the cap mid-chunk', async () => {
    await expect(
      readCapped(asSource(nodeSource([chunk(6), chunk(6)]).body), 10, 'fail')
    ).rejects.toBeInstanceOf(BodyTooLarge)
  })

  it('throws when the cap is passed by one byte on a chunk boundary', async () => {
    await expect(
      readCapped(asSource(nodeSource([chunk(5), chunk(5), chunk(1)]).body), 10, 'fail')
    ).rejects.toMatchObject({ code: 'too-large' })
  })

  it('handles empty and null bodies', async () => {
    expect((await readCapped(asSource(nodeSource([]).body), 10, 'fail')).byteLength).toBe(0)
    expect((await readCapped(null, 10, 'fail')).byteLength).toBe(0)
    expect((await readCapped(undefined, 10, 'fail')).byteLength).toBe(0)
  })

  it('destroys a Node stream at the cap', async () => {
    const src = nodeSource([chunk(6), chunk(6), chunk(6), chunk(6)])
    await expect(readCapped(asSource(src.body), 10, 'fail')).rejects.toBeInstanceOf(BodyTooLarge)
    expect(src.body.destroyed).toBe(true)
    expect(src.pulled()).toBeLessThan(4)
  })

  it('cancels a web stream at the cap', async () => {
    const src = webSource([chunk(6), chunk(6), chunk(6)])
    await expect(readCapped(asSource(src.body), 10, 'fail')).rejects.toBeInstanceOf(BodyTooLarge)
    expect(src.cancelled()).toBe(true)
  })

  it('refuses a declared length over the cap without reading', async () => {
    const src = nodeSource([chunk(1)])
    await expect(
      readCapped(asSource(src.body), 10, 'fail', { declaredLength: '11' })
    ).rejects.toBeInstanceOf(BodyTooLarge)
    expect(src.pulled()).toBe(0)
    expect(src.body.destroyed).toBe(true)
  })

  it('refuses a numeric declared length over the cap and cancels a web stream', async () => {
    const src = webSource([chunk(1)])
    await expect(
      readCapped(asSource(src.body), 10, 'fail', { declaredLength: 500 })
    ).rejects.toBeInstanceOf(BodyTooLarge)
    expect(src.pulled()).toBe(0)
    expect(src.cancelled()).toBe(true)
  })

  it('ignores a non-numeric or absent declared length', async () => {
    for (const declaredLength of ['abc', '', null, undefined]) {
      const bytes = await readCapped(asSource(nodeSource([chunk(4)]).body), 10, 'fail', {
        declaredLength
      })
      expect(bytes.byteLength).toBe(4)
    }
  })

  it('reads normally when the declared length is exactly the cap', async () => {
    const bytes = await readCapped(asSource(nodeSource([chunk(10)]).body), 10, 'fail', {
      declaredLength: '10'
    })
    expect(bytes.byteLength).toBe(10)
  })
})

describe('readCapped null', () => {
  it('returns everything under the cap', async () => {
    const bytes = await readCapped(asSource(nodeSource([chunk(3), chunk(4)]).body), 10, 'null')
    expect(bytes?.byteLength).toBe(7)
  })

  it('accepts exactly the cap', async () => {
    const bytes = await readCapped(asSource(nodeSource([chunk(5), chunk(5)]).body), 10, 'null')
    expect(bytes?.byteLength).toBe(10)
  })

  it('returns null when a chunk crosses the cap', async () => {
    expect(await readCapped(asSource(nodeSource([chunk(6), chunk(6)]).body), 10, 'null')).toBeNull()
  })

  it('returns null one byte past the cap on a chunk boundary', async () => {
    const body = asSource(nodeSource([chunk(5), chunk(5), chunk(1)]).body)
    expect(await readCapped(body, 10, 'null')).toBeNull()
  })

  it('handles empty and null bodies', async () => {
    expect((await readCapped(asSource(nodeSource([]).body), 10, 'null'))?.byteLength).toBe(0)
    expect((await readCapped(null, 10, 'null'))?.byteLength).toBe(0)
    expect((await readCapped(undefined, 10, 'null'))?.byteLength).toBe(0)
  })

  it('destroys a Node stream at the cap', async () => {
    const src = nodeSource([chunk(6), chunk(6), chunk(6), chunk(6)])
    expect(await readCapped(asSource(src.body), 10, 'null')).toBeNull()
    expect(src.body.destroyed).toBe(true)
    expect(src.pulled()).toBeLessThan(4)
  })

  it('cancels a web stream at the cap', async () => {
    const src = webSource([chunk(6), chunk(6), chunk(6)])
    expect(await readCapped(asSource(src.body), 10, 'null')).toBeNull()
    expect(src.cancelled()).toBe(true)
  })
})

describe('cappedChunks', () => {
  async function collect(gen: AsyncGenerator<Uint8Array>): Promise<{
    sizes: number[]
    error: unknown
  }> {
    const sizes: number[] = []
    try {
      for await (const c of gen) sizes.push(c.byteLength)
    } catch (error) {
      return { sizes, error }
    }
    return { sizes, error: null }
  }

  it('yields every chunk and ends normally at exactly the cap', async () => {
    const { sizes, error } = await collect(
      cappedChunks(asSource(nodeSource([chunk(4), chunk(6)]).body), 10)
    )
    expect(sizes).toEqual([4, 6])
    expect(error).toBeNull()
  })

  it('yields the chunks before the one that crosses, then throws', async () => {
    const src = nodeSource([chunk(4), chunk(4), chunk(4), chunk(4)])
    const { sizes, error } = await collect(cappedChunks(asSource(src.body), 10))
    expect(sizes).toEqual([4, 4])
    expect(error).toBeInstanceOf(BodyTooLarge)
    expect(src.body.destroyed).toBe(true)
    expect(src.pulled()).toBeLessThan(4)
  })

  it('throws on the chunk after a boundary hit', async () => {
    const { sizes, error } = await collect(
      cappedChunks(asSource(nodeSource([chunk(5), chunk(5), chunk(1)]).body), 10)
    )
    expect(sizes).toEqual([5, 5])
    expect(error).toMatchObject({ code: 'too-large' })
  })

  it('cancels a web stream when it throws', async () => {
    const src = webSource([chunk(6), chunk(6), chunk(6)])
    const { sizes, error } = await collect(cappedChunks(asSource(src.body), 10))
    expect(sizes).toEqual([6])
    expect(error).toBeInstanceOf(BodyTooLarge)
    expect(src.cancelled()).toBe(true)
  })

  it('ends normally for an empty body', async () => {
    const { sizes, error } = await collect(cappedChunks(asSource(nodeSource([]).body), 10))
    expect(sizes).toEqual([])
    expect(error).toBeNull()
  })
})
