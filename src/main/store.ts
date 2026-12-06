import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const KEY = /^[a-z][a-z0-9-]{0,40}$/

export interface JsonStore {
  read(key: string): Promise<unknown>
  write(key: string, value: unknown): Promise<void>
}

function assertKey(key: string): void {
  if (!KEY.test(key)) throw new Error(`Invalid key: ${JSON.stringify(key)}`)
}

/**
 * One JSON document per key inside `dir`. Writes go to a temp file first and are renamed
 * into place, so a crash mid-write never leaves a half-written settings file.
 */
export function createJsonStore(dir: string): JsonStore {
  let queue: Promise<void> = Promise.resolve()

  return {
    async read(key) {
      assertKey(key)
      const file = join(dir, `${key}.json`)
      let raw: string
      try {
        raw = await readFile(file, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
        throw error
      }
      try {
        return JSON.parse(raw)
      } catch {
        // Keep the damaged file for inspection, then start from defaults.
        await rename(file, join(dir, `${key}.corrupt-${Date.now()}.json`))
        return undefined
      }
    },

    async write(key, value) {
      assertKey(key)
      const run = async (): Promise<void> => {
        await mkdir(dir, { recursive: true })
        const file = join(dir, `${key}.json`)
        const tmp = `${file}.${process.pid}.tmp`
        await writeFile(tmp, JSON.stringify(value, null, 2), 'utf8')
        await rename(tmp, file)
      }
      queue = queue.then(run, run)
      return queue
    }
  }
}
