// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
// @ts-expect-error plain ESM script with no type declarations
import { mergeMacUpdateInfo, mergeMacUpdateFiles } from './merge-mac-update-info.mjs'
// @ts-expect-error plain ESM script with no type declarations
import { parseUpdateInfo } from './update-info.mjs'

const perArch = (arch: string, version = '2.0.0'): string => `version: ${version}
files:
  - url: raven-reader-${version}-${arch}.zip
    sha512: zip-${arch}==
    size: 100
    blockMapSize: 10
  - url: raven-reader-${version}-${arch}.dmg
    sha512: dmg-${arch}==
    size: 200
path: raven-reader-${version}-${arch}.zip
sha512: zip-${arch}==
releaseDate: '2026-12-06T10:0${arch === 'x64' ? 1 : 0}:00.000Z'
`

describe('mergeMacUpdateInfo', () => {
  it('lists both architectures in one file', () => {
    const merged = mergeMacUpdateInfo(
      parseUpdateInfo(perArch('arm64')),
      parseUpdateInfo(perArch('x64'))
    )
    expect(merged.version).toBe('2.0.0')
    expect(merged.files.map((f: { url: string }) => f.url)).toEqual([
      'raven-reader-2.0.0-x64.zip',
      'raven-reader-2.0.0-x64.dmg',
      'raven-reader-2.0.0-arm64.zip',
      'raven-reader-2.0.0-arm64.dmg'
    ])
    // The legacy single-file fields point at the x64 zip; electron-updater reads `files`.
    expect(merged.path).toBe('raven-reader-2.0.0-x64.zip')
    expect(merged.sha512).toBe('zip-x64==')
    // The later of the two build times.
    expect(merged.releaseDate).toBe('2026-12-06T10:01:00.000Z')
  })

  it('refuses builds of different versions', () => {
    expect(() =>
      mergeMacUpdateInfo(
        parseUpdateInfo(perArch('arm64', '2.0.0')),
        parseUpdateInfo(perArch('x64', '2.0.1'))
      )
    ).toThrow(/version/)
  })

  it('refuses an input whose files are not its architecture', () => {
    expect(() =>
      mergeMacUpdateInfo(parseUpdateInfo(perArch('x64')), parseUpdateInfo(perArch('x64')))
    ).toThrow(/arm64/)
  })

  // The rule electron-updater itself applies to the merged list on each kind of Mac.
  it('leaves each Mac exactly one zip for its architecture', () => {
    const { MacUpdater } = createRequire(import.meta.url)('electron-updater/out/MacUpdater')
    const merged = mergeMacUpdateInfo(
      parseUpdateInfo(perArch('arm64')),
      parseUpdateInfo(perArch('x64'))
    )
    const resolved = merged.files.map((f: { url: string }) => ({
      url: new URL(`https://github.com/mrgodhani/raven-reader/releases/download/v2.0.0/${f.url}`),
      info: f
    }))
    const zipsFor = (isArm64Mac: boolean): string[] =>
      MacUpdater.filterFilesForArch(resolved, isArm64Mac)
        .map((f: { info: { url: string } }) => f.info.url)
        .filter((url: string) => url.endsWith('.zip'))
    expect(zipsFor(true)).toEqual(['raven-reader-2.0.0-arm64.zip'])
    expect(zipsFor(false)).toEqual(['raven-reader-2.0.0-x64.zip'])
  })
})

describe('mergeMacUpdateFiles', () => {
  const dirWith = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), 'raven-merge-'))
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
    return dir
  }

  it('writes latest-mac.yml and removes the per-architecture files', () => {
    const dir = dirWith({
      'latest-mac-arm64.yml': perArch('arm64'),
      'latest-mac-x64.yml': perArch('x64')
    })
    mergeMacUpdateFiles(dir)
    expect(existsSync(join(dir, 'latest-mac-arm64.yml'))).toBe(false)
    expect(existsSync(join(dir, 'latest-mac-x64.yml'))).toBe(false)
    const merged = parse(readFileSync(join(dir, 'latest-mac.yml'), 'utf8'))
    expect(merged.files).toHaveLength(4)
  })

  it('changes nothing when an input is missing', () => {
    const dir = dirWith({ 'latest-mac-arm64.yml': perArch('arm64') })
    expect(() => mergeMacUpdateFiles(dir)).toThrow(/latest-mac-x64\.yml/)
    expect(existsSync(join(dir, 'latest-mac-arm64.yml'))).toBe(true)
    expect(existsSync(join(dir, 'latest-mac.yml'))).toBe(false)
  })

  it('refuses to overwrite a latest-mac.yml that is already there', () => {
    const dir = dirWith({
      'latest-mac-arm64.yml': perArch('arm64'),
      'latest-mac-x64.yml': perArch('x64'),
      'latest-mac.yml': perArch('x64')
    })
    expect(() => mergeMacUpdateFiles(dir)).toThrow(/already/)
  })
})
