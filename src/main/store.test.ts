// @vitest-environment node
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createJsonStore } from './store'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'raven-store-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('createJsonStore', () => {
  it('returns undefined for a key that was never written', async () => {
    expect(await createJsonStore(dir).read('settings')).toBeUndefined()
  })

  it('round-trips a document through disk', async () => {
    const store = createJsonStore(dir)
    await store.write('settings', { theme: 'dark', list: { showSummary: false } })
    expect(await createJsonStore(dir).read('settings')).toEqual({
      theme: 'dark',
      list: { showSummary: false }
    })
  })

  it('writes atomically, leaving no temp files behind', async () => {
    const store = createJsonStore(dir)
    await store.write('library', { a: 1 })
    await store.write('library', { a: 2 })
    expect((await readdir(dir)).sort()).toEqual(['library.json'])
    expect(JSON.parse(await readFile(join(dir, 'library.json'), 'utf8'))).toEqual({ a: 2 })
  })

  it('sets aside a corrupt file and reports it as missing', async () => {
    await writeFile(join(dir, 'settings.json'), '{ not json')
    expect(await createJsonStore(dir).read('settings')).toBeUndefined()
    const files = await readdir(dir)
    expect(files.some((f) => f.startsWith('settings.corrupt-'))).toBe(true)
    expect(files).not.toContain('settings.json')
  })

  it('refuses keys that could escape the directory', async () => {
    const store = createJsonStore(dir)
    await expect(store.read('../secrets')).rejects.toThrow(/invalid key/i)
    await expect(store.write('a/b', {})).rejects.toThrow(/invalid key/i)
    await expect(store.write('', {})).rejects.toThrow(/invalid key/i)
  })
})
