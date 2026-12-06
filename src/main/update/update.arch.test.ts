// @vitest-environment node
// electron-updater stays behind one adapter in the main process, so the rest of the app depends
// only on UpdaterPort and nothing in the window can reach it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..', '..')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(ts|vue)$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : []
  })
}

const IMPORTS_UPDATER =
  /from\s+['"]electron-updater(\/[^'"]*)?['"]|require\(\s*['"]electron-updater/

describe('electron-updater boundary', () => {
  it('is imported only by src/main/update/updater.ts', () => {
    const importers = sources(SRC)
      .filter((file) => IMPORTS_UPDATER.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file).split(sep).join('/'))
    expect(importers).toEqual(['main/update/updater.ts'])
  })
})
