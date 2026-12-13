// The one capped reader for response bodies. Each client picks what happens at the cap:
// `truncate` keeps exactly the cap (fetchText), `fail` throws (sync, with an optional declared
// length checked before reading), `null` gives up quietly (AI's JSON and error bodies), and
// `cappedChunks` counts a stream as it passes (AI's server-sent events). Exactly the cap is
// always accepted. At the cap the source is released: a Node stream is destroyed and a web
// stream is cancelled, so no more of it is read.

/** A response body: undici `request`'s Node stream or `fetch`'s web ReadableStream. */
export type BodySource = AsyncIterable<Uint8Array>

/** Thrown by the `fail` mode and by `cappedChunks`. Clients map it to their own error type. */
export class BodyTooLarge extends Error {
  readonly code = 'too-large'
  constructor() {
    super('too-large')
    this.name = 'BodyTooLarge'
  }
}

type Releasable = { destroy?: () => unknown; cancel?: () => Promise<unknown>; locked?: boolean }

// While a `for await` holds a web stream it is locked, and leaving the loop cancels it; outside
// a loop (the declared-length check) it is cancelled here. A Node stream is destroyed either way.
async function release(body: BodySource): Promise<void> {
  const source = body as Releasable
  if (typeof source.destroy === 'function') source.destroy()
  else if (typeof source.cancel === 'function' && !source.locked) {
    await source.cancel().catch(() => undefined)
  }
}

async function gather(
  body: BodySource,
  max: number,
  keepPart: boolean
): Promise<{ bytes: Uint8Array; over: boolean }> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const chunk of body) {
    if (size + chunk.byteLength > max) {
      if (keepPart) {
        parts.push(chunk.subarray(0, max - size))
        size = max
      }
      await release(body)
      return { bytes: Buffer.concat(parts, size), over: true }
    }
    parts.push(chunk)
    size += chunk.byteLength
  }
  return { bytes: Buffer.concat(parts, size), over: false }
}

export function readCapped(
  body: BodySource | null | undefined,
  max: number,
  mode: 'truncate'
): Promise<{ bytes: Uint8Array; truncated: boolean }>
export function readCapped(
  body: BodySource | null | undefined,
  max: number,
  mode: 'fail',
  options?: { declaredLength?: string | number | null }
): Promise<Uint8Array>
export function readCapped(
  body: BodySource | null | undefined,
  max: number,
  mode: 'null'
): Promise<Uint8Array | null>
export async function readCapped(
  body: BodySource | null | undefined,
  max: number,
  mode: 'truncate' | 'fail' | 'null',
  options: { declaredLength?: string | number | null } = {}
): Promise<{ bytes: Uint8Array; truncated: boolean } | Uint8Array | null> {
  if (!body) {
    return mode === 'truncate' ? { bytes: new Uint8Array(), truncated: false } : new Uint8Array()
  }
  if (mode === 'truncate') {
    const { bytes, over } = await gather(body, max, true)
    return { bytes, truncated: over }
  }
  if (mode === 'fail') {
    const declared = Number(options.declaredLength ?? Number.NaN)
    if (Number.isFinite(declared) && declared > max) {
      await release(body)
      throw new BodyTooLarge()
    }
    const { bytes, over } = await gather(body, max, false)
    if (over) throw new BodyTooLarge()
    return bytes
  }
  const { bytes, over } = await gather(body, max, false)
  return over ? null : bytes
}

/** Yields each chunk; throws BodyTooLarge once the total passes max, after all before it. */
export async function* cappedChunks(body: BodySource, max: number): AsyncGenerator<Uint8Array> {
  let size = 0
  for await (const chunk of body) {
    size += chunk.byteLength
    if (size > max) {
      await release(body)
      throw new BodyTooLarge()
    }
    yield chunk
  }
}
