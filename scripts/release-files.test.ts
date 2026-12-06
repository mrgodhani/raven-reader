// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM script with no type declarations
import { missingFiles } from './release-files.mjs'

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
