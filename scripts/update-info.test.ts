// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
// @ts-expect-error plain ESM script with no type declarations
import { parseUpdateInfo, stringifyUpdateInfo } from './update-info.mjs'

// The shape electron-builder 26 writes for latest-mac.yml (js-yaml dump).
const sample = `version: 2.0.0
files:
  - url: raven-reader-2.0.0-arm64.zip
    sha512: q1w2e3r4t5y6u7i8o9p0+/==
    size: 123456789
    blockMapSize: 130000
  - url: raven-reader-2.0.0-arm64.dmg
    sha512: a1s2d3f4g5h6j7k8l9==
    size: 133456789
path: raven-reader-2.0.0-arm64.zip
sha512: q1w2e3r4t5y6u7i8o9p0+/==
releaseDate: '2026-12-06T10:00:00.000Z'
`

describe('parseUpdateInfo', () => {
  it('reads what electron-builder writes, as the yaml package does', () => {
    expect(parseUpdateInfo(sample)).toEqual(parse(sample))
  })

  it('reads double-quoted and escaped single-quoted values', () => {
    const text = `version: "2.0.0"\nfiles: []\nreleaseDate: 'it''s'\n`
    expect(parseUpdateInfo(text)).toEqual({ version: '2.0.0', files: [], releaseDate: "it's" })
  })

  it('keeps a version string as a string', () => {
    expect(parseUpdateInfo('version: 2.0\nfiles: []\n').version).toBe('2.0')
  })

  it('refuses structure it does not know, rather than guessing', () => {
    expect(() => parseUpdateInfo('version: 2.0.0\nreleaseNotes: |\n  text\n')).toThrow()
    expect(() => parseUpdateInfo('version: 2.0.0\n  stray: indent\n')).toThrow()
    expect(() => parseUpdateInfo('just text\n')).toThrow()
  })

  it('refuses a file without a url or sha512', () => {
    expect(() => parseUpdateInfo('version: 2.0.0\nfiles:\n  - size: 1\n')).toThrow(/url/)
  })
})

describe('stringifyUpdateInfo', () => {
  it('round-trips through the yaml package', () => {
    const info = parseUpdateInfo(sample)
    const text = stringifyUpdateInfo(info)
    expect(parse(text)).toEqual(info)
    expect(parseUpdateInfo(text)).toEqual(info)
  })

  it('quotes values YAML would otherwise read as another type', () => {
    const text = stringifyUpdateInfo({ version: '2.0', files: [], releaseDate: 'x: y' })
    expect(parse(text)).toEqual({ version: '2.0', files: [], releaseDate: 'x: y' })
  })
})
