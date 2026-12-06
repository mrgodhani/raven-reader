// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM script with no type declarations
import { releaseInfo } from './release-version.mjs'

describe('releaseInfo', () => {
  it('releases a version that has no tag yet', () => {
    expect(releaseInfo('2.0.0', [])).toEqual({
      version: '2.0.0',
      tag: 'v2.0.0',
      shouldRelease: true,
      prerelease: false,
      previousTag: null
    })
  })

  it('does not release a version whose tag exists', () => {
    expect(releaseInfo('2.0.0', ['v2.0.0']).shouldRelease).toBe(false)
  })

  it('marks a version with a hyphen suffix as a pre-release', () => {
    expect(releaseInfo('2.1.0-beta.1', []).prerelease).toBe(true)
  })

  it.each(['', 'v2.0.0', '2.0', '2.0.0.1', '2.0.x', ' 2.0.0'])('rejects %j', (version) => {
    expect(() => releaseInfo(version, [])).toThrow(/not semver/)
  })

  describe('previousTag', () => {
    it('ignores v1 tags, so the first v2 release has no baseline', () => {
      expect(releaseInfo('2.0.0', ['v1.0.80', 'v1.0.9-alpha']).previousTag).toBeNull()
    })

    it('picks the highest v2 tag below the version', () => {
      expect(releaseInfo('2.1.0', ['v2.0.0', 'v2.0.1']).previousTag).toBe('v2.0.1')
    })

    it('compares numbers, not strings', () => {
      expect(releaseInfo('2.0.11', ['v2.0.9', 'v2.0.10']).previousTag).toBe('v2.0.10')
    })

    it('skips tags above the version', () => {
      expect(releaseInfo('2.0.1', ['v2.0.0', 'v2.1.0']).previousTag).toBe('v2.0.0')
    })

    it('ranks a pre-release below its release and above the earlier release', () => {
      expect(releaseInfo('2.1.0', ['v2.0.0', 'v2.1.0-beta.1']).previousTag).toBe('v2.1.0-beta.1')
      expect(releaseInfo('2.1.0-beta.2', ['v2.0.0', 'v2.1.0-beta.1']).previousTag).toBe(
        'v2.1.0-beta.1'
      )
    })

    it('orders pre-release identifiers numerically', () => {
      expect(releaseInfo('2.1.0', ['v2.1.0-rc.2', 'v2.1.0-rc.10']).previousTag).toBe('v2.1.0-rc.10')
    })

    it('does not depend on input order and ignores unrelated tags', () => {
      expect(releaseInfo('2.0.2', ['junk', 'v2.0.1', 'v2.0.0', 'latest']).previousTag).toBe(
        'v2.0.1'
      )
    })

    it('never names the version itself', () => {
      expect(releaseInfo('2.0.1', ['v2.0.1', 'v2.0.0']).previousTag).toBe('v2.0.0')
    })
  })
})
