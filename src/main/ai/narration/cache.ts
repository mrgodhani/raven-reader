import { createHash, randomBytes } from 'node:crypto'
import * as nodeFs from 'node:fs/promises'
import { join } from 'node:path'
import { wavSeconds } from '../../../shared/ai/wav'

export const NARRATION_CACHE_MAX_BYTES = 100 * 1024 * 1024
const MAX_FILE_BYTES = 16 * 1024 * 1024
const KEY = /^[0-9a-f]{64}$/
const WAV_FILE = /^[0-9a-f]{64}\.wav$/
/** A temp file this old belongs to a crashed put, not a running one. */
const STALE_TEMP_MS = 10 * 60 * 1000
const TEMP_FILE = /^[0-9a-f]{64}\.[0-9a-f]+\.tmp$/

export type NarrationCacheFs = Pick<
  typeof nodeFs,
  'mkdir' | 'readdir' | 'readFile' | 'writeFile' | 'rename' | 'unlink' | 'stat' | 'utimes'
>

export type NarrationCache = {
  get(key: string): Promise<Uint8Array | null>
  put(key: string, wav: Uint8Array): Promise<void>
  size(): Promise<number>
  clear(): Promise<number>
}

/** Hex sha256 of the format version and every field that changes the audio, NUL-separated. */
export function narrationCacheKey(parts: {
  provider: string
  model: string
  voice: string
  text: string
}): string {
  const { provider, model, voice, text } = parts
  return createHash('sha256').update(['v1', provider, model, voice, text].join('\0')).digest('hex')
}

const codeOf = (e: unknown): string | undefined => (e as { code?: string } | null)?.code

export function createNarrationCache(opts: {
  dir: string
  maxBytes: number
  fs?: NarrationCacheFs
  now?: () => number
  log?: (message: string, error?: unknown) => void
}): NarrationCache {
  const { dir, maxBytes } = opts
  const fs = opts.fs ?? nodeFs
  const now = opts.now ?? Date.now
  const log = opts.log ?? ((m, e) => console.warn(m, e))
  const pathOf = (key: string): string => join(dir, `${key}.wav`)

  // Writes and removals run one at a time, so eviction never races a put.
  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T>(job: () => Promise<T>): Promise<T> => {
    const run = chain.then(job, job)
    chain = run.catch(() => undefined)
    return run
  }

  async function list(): Promise<string[]> {
    try {
      return await fs.readdir(dir)
    } catch (e) {
      if (codeOf(e) !== 'ENOENT') log('narration cache: cannot read directory', e)
      return []
    }
  }

  async function entries(): Promise<{ name: string; size: number; at: number }[]> {
    const out: { name: string; size: number; at: number }[] = []
    for (const name of await list()) {
      if (!WAV_FILE.test(name)) continue
      try {
        const s = await fs.stat(join(dir, name))
        out.push({ name, size: s.size, at: s.mtimeMs })
      } catch (e) {
        if (codeOf(e) !== 'ENOENT') log('narration cache: cannot stat a file', e)
      }
    }
    return out
  }

  async function touch(path: string): Promise<void> {
    const d = new Date(now())
    try {
      await fs.utimes(path, d, d)
    } catch (e) {
      log('narration cache: cannot update last-used time', e)
    }
  }

  async function remove(path: string): Promise<void> {
    try {
      await fs.unlink(path)
    } catch (e) {
      if (codeOf(e) !== 'ENOENT') log('narration cache: cannot remove a file', e)
    }
  }

  /** Removes temp files left by a crashed put; returns the bytes of the young ones (still in use). */
  async function sweepTemp(): Promise<number> {
    let young = 0
    for (const name of await list()) {
      if (!TEMP_FILE.test(name)) continue
      const path = join(dir, name)
      try {
        const s = await fs.stat(path)
        if (now() - s.mtimeMs > STALE_TEMP_MS) await fs.unlink(path)
        else young += s.size
      } catch (e) {
        if (codeOf(e) !== 'ENOENT') log('narration cache: cannot sweep a temp file', e)
      }
    }
    return young
  }

  let swept = false

  async function evict(keep: string): Promise<void> {
    const all = await entries()
    let total = all.reduce((n, f) => n + f.size, 0) + (await sweepTemp())
    const oldest = all.filter((f) => f.name !== keep).sort((a, b) => a.at - b.at)
    for (const f of oldest) {
      if (total <= maxBytes) break
      await remove(join(dir, f.name))
      total -= f.size
    }
  }

  return {
    async get(key) {
      if (!KEY.test(key)) return null
      const path = pathOf(key)
      let bytes: Uint8Array
      try {
        bytes = new Uint8Array(await fs.readFile(path))
      } catch (e) {
        if (codeOf(e) !== 'ENOENT') log('narration cache: cannot read a file', e)
        return null
      }
      if (wavSeconds(bytes) === null) {
        await serial(() => remove(path))
        return null
      }
      await touch(path)
      return bytes
    },

    put(key, wav) {
      if (!KEY.test(key)) return Promise.resolve()
      if (wav.length > MAX_FILE_BYTES || wav.length > maxBytes) return Promise.resolve()
      return serial(async () => {
        if (!swept) {
          swept = true
          await sweepTemp()
        }
        const tmp = join(dir, `${key}.${randomBytes(6).toString('hex')}.tmp`)
        try {
          await fs.mkdir(dir, { recursive: true })
          await fs.writeFile(tmp, wav)
          await fs.rename(tmp, pathOf(key))
        } catch (e) {
          log('narration cache: cannot store audio', e)
          await remove(tmp)
          return
        }
        await touch(pathOf(key))
        await evict(`${key}.wav`)
      })
    },

    /** Finished audio only: temp files of a put in flight or left by a crash are not counted. */
    async size() {
      return (await entries()).reduce((n, f) => n + f.size, 0)
    },

    clear() {
      return serial(async () => {
        let freed = 0
        for (const name of await list()) {
          if (!WAV_FILE.test(name) && !TEMP_FILE.test(name)) continue
          const path = join(dir, name)
          try {
            const s = await fs.stat(path)
            await fs.unlink(path)
            freed += s.size
          } catch (e) {
            if (codeOf(e) !== 'ENOENT') log('narration cache: cannot clear a file', e)
          }
        }
        return freed
      })
    }
  }
}
