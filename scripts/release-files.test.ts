// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM script with no type declarations
import { missingFiles, updateInfoProblems } from './release-files.mjs'

const complete = (v: string): string[] => [
  `raven-reader-${v}-arm64.dmg`,
  `raven-reader-${v}-x64.dmg`,
  `raven-reader-${v}-arm64.zip`,
  `raven-reader-${v}-x64.zip`,
  `raven-reader-${v}-x86_64.AppImage`,
  `raven-reader-${v}-arm64.AppImage`,
  `raven-reader_${v}_amd64.deb`,
  `raven-reader_${v}_arm64.deb`,
  `raven-reader_${v}_amd64.snap`,
  `raven-reader_${v}_arm64.snap`,
  `raven-reader-${v}-arm64.dmg.blockmap`
]

describe('missingFiles', () => {
  it('reports nothing for a complete set', () => {
    expect(missingFiles('2.0.0', complete('2.0.0'))).toEqual([])
  })

  it('names every installer that is absent', () => {
    const files = complete('2.0.0').filter((f) => !f.endsWith('arm64.zip') && !f.endsWith('.deb'))
    expect(missingFiles('2.0.0', files)).toEqual([
      'mac arm64 zip',
      'linux x64 deb',
      'linux arm64 deb'
    ])
  })

  it('does not count a blockmap as its installer', () => {
    const files = complete('2.0.0').filter((f) => f !== 'raven-reader-2.0.0-arm64.dmg')
    expect(missingFiles('2.0.0', files)).toEqual(['mac arm64 dmg'])
  })

  it('does not accept files from another version', () => {
    expect(missingFiles('2.0.1', complete('2.0.0'))).toHaveLength(10)
  })

  it('treats the dots in a version literally', () => {
    expect(missingFiles('2.0.0', complete('2x0x0'))).toHaveLength(10)
  })

  it('can leave out targets that are deliberately dropped', () => {
    const files = complete('2.0.0').filter((f) => !f.endsWith('arm64.snap'))
    expect(missingFiles('2.0.0', files, { skip: ['linux arm64 snap'] })).toEqual([])
  })
})

describe('updateInfoProblems', () => {
  const sha = (text: string): string => createHash('sha512').update(text).digest('base64')
  const yml = (version: string, files: Record<string, string>): string =>
    `version: ${version}\nfiles:\n${Object.entries(files)
      .map(([url, hash]) => `  - url: ${url}\n    sha512: ${hash}\n    size: 1\n`)
      .join('')}releaseDate: '2026-12-06T10:00:00.000Z'\n`

  /** A release directory with one installer per metadata file, all consistent. */
  const release = (version = '2.0.0'): string => {
    const dir = mkdtempSync(join(tmpdir(), 'raven-release-'))
    const installers = {
      'latest-mac.yml': [`raven-reader-${version}-x64.zip`, `raven-reader-${version}-arm64.zip`],
      'latest-linux.yml': [`raven-reader-${version}-x86_64.AppImage`],
      'latest-linux-arm64.yml': [`raven-reader-${version}-arm64.AppImage`]
    }
    for (const [meta, names] of Object.entries(installers)) {
      const hashes: Record<string, string> = {}
      for (const name of names) {
        writeFileSync(join(dir, name), `bytes of ${name}`)
        hashes[name] = sha(`bytes of ${name}`)
      }
      writeFileSync(join(dir, meta), yml(version, hashes))
    }
    return dir
  }

  it('accepts a release whose metadata matches its files', () => {
    expect(updateInfoProblems('2.0.0', release())).toEqual([])
  })

  it('names a missing metadata file', () => {
    const dir = release()
    rmSync(join(dir, 'latest-linux-arm64.yml'))
    expect(updateInfoProblems('2.0.0', dir)).toEqual(['latest-linux-arm64.yml is missing'])
  })

  it('refuses metadata for another version', () => {
    const dir = release()
    const text = readFileSync(join(dir, 'latest-mac.yml'), 'utf8')
    writeFileSync(join(dir, 'latest-mac.yml'), text.replace('version: 2.0.0', 'version: 1.9.0'))
    expect(updateInfoProblems('2.0.0', dir)).toEqual(['latest-mac.yml names version 1.9.0'])
  })

  it('refuses a listed file that is not in the release', () => {
    const dir = release()
    rmSync(join(dir, 'raven-reader-2.0.0-x86_64.AppImage'))
    expect(updateInfoProblems('2.0.0', dir)).toEqual([
      'latest-linux.yml lists raven-reader-2.0.0-x86_64.AppImage, which is not in the release'
    ])
  })

  it('refuses a listed file whose hash does not match', () => {
    const dir = release()
    writeFileSync(join(dir, 'raven-reader-2.0.0-arm64.zip'), 'other bytes')
    expect(updateInfoProblems('2.0.0', dir)).toEqual([
      'latest-mac.yml has the wrong sha512 for raven-reader-2.0.0-arm64.zip'
    ])
  })

  it('refuses a listed file outside the release directory', () => {
    const dir = release()
    writeFileSync(
      join(dir, 'latest-linux.yml'),
      yml('2.0.0', { '../raven-reader-2.0.0-x86_64.AppImage': 'x' })
    )
    expect(updateInfoProblems('2.0.0', dir)).toEqual([
      'latest-linux.yml lists ../raven-reader-2.0.0-x86_64.AppImage, which is not in the release'
    ])
  })

  it('reports metadata that cannot be read', () => {
    const dir = release()
    writeFileSync(join(dir, 'latest-mac.yml'), 'not: [valid\n')
    expect(updateInfoProblems('2.0.0', dir)[0]).toMatch(/^latest-mac\.yml can’t be read: /)
  })
})

describe('Windows packages', () => {
  // Windows ships only through the Microsoft Store; the GitHub Release carries no Windows file.
  it('expects no Windows file in the GitHub Release', () => {
    const complete = [
      'raven-reader-2.0.0-arm64.dmg',
      'raven-reader-2.0.0-arm64.zip',
      'raven-reader-2.0.0-x64.dmg',
      'raven-reader-2.0.0-x64.zip',
      'raven-reader-2.0.0-x86_64.AppImage',
      'raven-reader_2.0.0_amd64.deb',
      'raven-reader_2.0.0_amd64.snap',
      'raven-reader-2.0.0-arm64.AppImage',
      'raven-reader_2.0.0_arm64.deb',
      'raven-reader_2.0.0_arm64.snap'
    ]
    expect(missingFiles('2.0.0', complete)).toEqual([])
  })
})
