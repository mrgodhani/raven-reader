import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'

export type ReadResult =
  { ok: true; name: string; text: string } | { ok: false; error: 'too-large' | 'unreadable' }

export type WriteResult = { ok: true; path: string } | { ok: false; error: 'unwritable' }

/** Reads a file the reader picked, refusing anything over the size limit before reading it. */
export async function readTextFile(path: string, maxBytes = 5 * 1024 * 1024): Promise<ReadResult> {
  try {
    const info = await stat(path)
    if (info.size > maxBytes) return { ok: false, error: 'too-large' }
    return { ok: true, name: basename(path), text: await readFile(path, 'utf8') }
  } catch {
    return { ok: false, error: 'unreadable' }
  }
}

export async function writeTextFile(path: string, text: string): Promise<WriteResult> {
  try {
    await writeFile(path, text, 'utf8')
    return { ok: true, path }
  } catch {
    return { ok: false, error: 'unwritable' }
  }
}
