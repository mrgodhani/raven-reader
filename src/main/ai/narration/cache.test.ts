// @vitest-environment node
import * as realFs from 'node:fs/promises'
import { mkdtemp, readdir, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNarrationCache, narrationCacheKey, NARRATION_CACHE_MAX_BYTES } from './cache'

function wav(samples: number, fill = 0): Uint8Array {
  const data = samples * 2
  const b = new Uint8Array(44 + data)
  const v = new DataView(b.buffer)
  const tag = (at: number, s: string): void => {
    for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i)
  }
  tag(0, 'RIFF')
  v.setUint32(4, 36 + data, true)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, 24000, true)
  v.setUint32(28, 48000, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  tag(36, 'data')
  v.setUint32(40, data, true)
  b.fill(fill, 44)
  return b
}

const k = (n: number): string => n.toString(16).padStart(64, '0')

let root: string
let dir: string
let tick: number
const now = (): number => 1_700_000_000_000 + tick++ * 10_000
const log = vi.fn()

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'raven-narr-'))
  dir = join(root, 'narration')
  tick = 0
  log.mockReset()
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const files = async (): Promise<string[]> => (await readdir(dir)).sort()

describe('narrationCacheKey', () => {
  const base = { provider: 'openai', model: 'tts-1', voice: 'alloy', text: 'Hello' }
  it('is 64 lowercase hex and stable', () => {
    expect(narrationCacheKey(base)).toMatch(/^[0-9a-f]{64}$/)
    expect(narrationCacheKey(base)).toBe(narrationCacheKey({ ...base }))
  })
  it('changes with every field', () => {
    const keys = new Set([
      narrationCacheKey(base),
      narrationCacheKey({ ...base, provider: 'x' }),
      narrationCacheKey({ ...base, model: 'x' }),
      narrationCacheKey({ ...base, voice: 'x' }),
      narrationCacheKey({ ...base, text: 'x' })
    ])
    expect(keys.size).toBe(5)
  })
  it('separates fields unambiguously', () => {
    const a = narrationCacheKey({ ...base, provider: 'ab', model: 'c' })
    const b = narrationCacheKey({ ...base, provider: 'a', model: 'bc' })
    expect(a).not.toBe(b)
  })
})

describe('createNarrationCache', () => {
  it('exports a 100 MB default', () => {
    expect(NARRATION_CACHE_MAX_BYTES).toBe(100 * 1024 * 1024)
  })

  it('round-trips and names files by hex only', async () => {
    const c = createNarrationCache({ dir, maxBytes: 1e6, now, log })
    const w = wav(100, 3)
    await c.put(k(1), w)
    expect(await files()).toEqual([`${k(1)}.wav`])
    expect(Array.from((await c.get(k(1)))!)).toEqual(Array.from(w))
    expect(await c.get(k(2))).toBeNull()
    expect(await c.size()).toBe(w.length)
  })

  it('rejects malformed keys without touching the disk', async () => {
    const c = createNarrationCache({ dir, maxBytes: 1e6, now, log })
    await writeFile(join(root, 'x.wav'), wav(10)).catch(() => {})
    expect(await c.get('../x')).toBeNull()
    expect(await c.get(k(1).toUpperCase())).toBeNull()
    await c.put('../x', wav(10))
    await c.put('abc', wav(10))
    await expect(realFs.stat(join(root, 'x.wav'))).resolves.toBeTruthy()
    expect(await c.size()).toBe(0)
  })

  it('deletes a corrupt file and reports a miss', async () => {
    const c = createNarrationCache({ dir, maxBytes: 1e6, now, log })
    await c.put(k(1), wav(10))
    await writeFile(join(dir, `${k(1)}.wav`), new Uint8Array([1, 2, 3]))
    expect(await c.get(k(1))).toBeNull()
    expect(await files()).toEqual([])
  })

  it('evicts the least recently read file first', async () => {
    const w = wav(100)
    const c = createNarrationCache({ dir, maxBytes: w.length * 2, now, log })
    await c.put(k(1), w)
    await c.put(k(2), w)
    await c.get(k(1)) // 1 is now newer than 2
    await c.put(k(3), w)
    expect(await files()).toEqual([`${k(1)}.wav`, `${k(3)}.wav`])
  })

  it('never evicts the file just written, and skips one over the cap', async () => {
    const w = wav(100)
    const c = createNarrationCache({ dir, maxBytes: w.length, now, log })
    await c.put(k(1), w)
    await c.put(k(2), w)
    expect(await files()).toEqual([`${k(2)}.wav`])
    await c.put(k(3), wav(200))
    expect(await files()).toEqual([`${k(2)}.wav`])
  })

  it('does not store a file over 16 MiB', async () => {
    const c = createNarrationCache({ dir, maxBytes: 1e9, now, log })
    await c.put(k(1), wav(8 * 1024 * 1024 + 1))
    expect(await c.size()).toBe(0)
  })

  it('leaves no .wav and no throw when rename fails', async () => {
    const fs = { ...realFs, rename: vi.fn().mockRejectedValue(new Error('boom')) }
    const c = createNarrationCache({ dir, maxBytes: 1e6, fs, now, log })
    await expect(c.put(k(1), wav(10))).resolves.toBeUndefined()
    expect((await files()).filter((f) => f.endsWith('.wav'))).toEqual([])
    expect(log).toHaveBeenCalled()
  })

  it('treats an uncreatable directory as a logged miss', async () => {
    const blocker = join(root, 'file')
    await writeFile(blocker, 'x')
    const c = createNarrationCache({ dir: join(blocker, 'sub'), maxBytes: 1e6, now, log })
    await expect(c.put(k(1), wav(10))).resolves.toBeUndefined()
    expect(await c.get(k(1))).toBeNull()
    expect(await c.size()).toBe(0)
    expect(await c.clear()).toBe(0)
    expect(log).toHaveBeenCalled()
  })

  it('clear removes only cache files and temp leftovers, and returns bytes freed', async () => {
    const c = createNarrationCache({ dir, maxBytes: 1e6, now, log })
    const w = wav(50)
    await c.put(k(1), w)
    await c.put(k(2), w)
    await writeFile(join(dir, `${k(3)}.abc.tmp`), new Uint8Array(7))
    await writeFile(join(dir, 'notes.txt'), 'keep')
    await writeFile(join(dir, `${k(4)}.wav.bak`), 'keep')
    expect(await c.size()).toBe(w.length * 2)
    expect(await c.clear()).toBe(w.length * 2 + 7)
    expect(await files()).toEqual([`${k(4)}.wav.bak`, 'notes.txt'])
    expect((await stat(join(dir, 'notes.txt'))).size).toBe(4)
  })

  it('survives two concurrent puts of the same key', async () => {
    const c = createNarrationCache({ dir, maxBytes: 1e6, now, log })
    const w = wav(100, 5)
    await Promise.all([c.put(k(1), w), c.put(k(1), w)])
    expect(await files()).toEqual([`${k(1)}.wav`])
    expect(Array.from((await c.get(k(1)))!)).toEqual(Array.from(w))
  })

  describe('temp files', () => {
    const tmpName = (n: number): string => `${k(n)}.abc123.tmp`
    const plant = async (name: string, bytes: number, ageMs: number): Promise<string> => {
      await realFs.mkdir(dir, { recursive: true })
      const path = join(dir, name)
      await writeFile(path, new Uint8Array(bytes))
      const at = new Date(Date.now() - ageMs)
      await realFs.utimes(path, at, at)
      return path
    }
    const clock = (): number => Date.now()

    it('removes a stale temp file after a put', async () => {
      await plant(tmpName(9), 100, 60 * 60 * 1000)
      const c = createNarrationCache({ dir, maxBytes: 1e6, now: clock, log })
      await c.put(k(1), wav(10))
      expect(await files()).toStrictEqual([`${k(1)}.wav`])
    })

    it('keeps a fresh temp file', async () => {
      await plant(tmpName(9), 100, 1000)
      const c = createNarrationCache({ dir, maxBytes: 1e6, now: clock, log })
      await c.put(k(1), wav(10))
      expect(await files()).toContain(tmpName(9))
    })

    it('counts a fresh temp file toward the cap, but size() sums only audio', async () => {
      const size = wav(100).length
      await plant(tmpName(9), size, 1000)
      const c = createNarrationCache({ dir, maxBytes: size * 2 + 10, now: clock, log })
      await c.put(k(1), wav(100))
      await c.put(k(2), wav(100))
      // 2 wavs + the young temp file exceed the cap, so the older wav goes.
      expect(await files()).toStrictEqual([tmpName(9), `${k(2)}.wav`].sort())
      expect(await c.size()).toBe(size)
    })

    it('logs a sweep failure instead of throwing', async () => {
      const stale = await plant(tmpName(9), 10, 60 * 60 * 1000)
      const fs = {
        ...realFs,
        unlink: vi.fn(async (p: string) => {
          if (p === stale) throw Object.assign(new Error('denied'), { code: 'EACCES' })
          return realFs.unlink(p)
        })
      } as unknown as typeof realFs
      const c = createNarrationCache({ dir, maxBytes: 1e6, fs, now: clock, log })
      await expect(c.put(k(1), wav(10))).resolves.toBeUndefined()
      expect(log).toHaveBeenCalledWith(
        'narration cache: cannot sweep a temp file',
        expect.anything()
      )
      expect(await files()).toContain(`${k(1)}.wav`)
    })
  })
})
