// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readTextFile, writeTextFile } from './files'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'raven-files-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('readTextFile', () => {
  it('reads a chosen file as text with its name', async () => {
    const path = join(dir, 'feeds.opml')
    await writeFile(path, '<opml/>')
    expect(await readTextFile(path)).toEqual({ ok: true, name: 'feeds.opml', text: '<opml/>' })
  })

  it('refuses files over the size limit without reading them', async () => {
    const path = join(dir, 'huge.opml')
    await writeFile(path, 'x'.repeat(2000))
    expect(await readTextFile(path, 1000)).toEqual({ ok: false, error: 'too-large' })
  })

  it('reports a file that cannot be read', async () => {
    expect(await readTextFile(join(dir, 'missing.opml'))).toEqual({
      ok: false,
      error: 'unreadable'
    })
  })
})

describe('writeTextFile', () => {
  it('writes the export and returns where it went', async () => {
    const path = join(dir, 'Raven Reader subscriptions.opml')
    expect(await writeTextFile(path, '<opml/>')).toEqual({ ok: true, path })
    expect(await readFile(path, 'utf8')).toBe('<opml/>')
  })
})
