// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  CHECK_INTERVAL_MS,
  DEFAULT_UPDATE_PREFS,
  isDue,
  isNewerVersion,
  isVersion,
  releasePageUrl,
  repairUpdatePrefs,
  updateModeFor
} from './update'

describe('updateModeFor', () => {
  it('lets macOS and the AppImage update themselves', () => {
    expect(updateModeFor('mac')).toBe('auto')
    expect(updateModeFor('appimage')).toBe('auto')
  })

  it('only tells .deb and snap installs about a new version', () => {
    expect(updateModeFor('deb')).toBe('notify')
    expect(updateModeFor('snap')).toBe('notify')
  })

  it('never checks from an unpackaged build', () => {
    expect(updateModeFor('unpackaged')).toBe('none')
  })

  it('never checks from a Microsoft Store install, which the Store updates', () => {
    expect(updateModeFor('store')).toBe('none')
  })
})

describe('isDue', () => {
  const now = new Date('2026-12-06T12:00:00.000Z')
  const on = { autoCheck: true }
  const ago = (ms: number): string => new Date(now.getTime() - ms).toISOString()

  it('is never due while automatic checks are off', () => {
    expect(isDue(now, null, { autoCheck: false })).toBe(false)
    expect(isDue(now, ago(CHECK_INTERVAL_MS * 10), { autoCheck: false })).toBe(false)
  })

  it('is due when Raven has never checked', () => {
    expect(isDue(now, null, on)).toBe(true)
  })

  it('is due once six hours have passed, and not before', () => {
    expect(isDue(now, ago(CHECK_INTERVAL_MS - 1), on)).toBe(false)
    expect(isDue(now, ago(CHECK_INTERVAL_MS), on)).toBe(true)
  })

  it('treats an unreadable time as never checked', () => {
    expect(isDue(now, 'yesterday', on)).toBe(true)
  })

  it('treats a time in the future (a clock moved back) as due', () => {
    expect(isDue(now, ago(-CHECK_INTERVAL_MS), on)).toBe(true)
  })
})

describe('repairUpdatePrefs', () => {
  it('keeps a valid choice', () => {
    expect(repairUpdatePrefs({ autoCheck: false })).toEqual({ autoCheck: false })
  })

  it('falls back to checking automatically for anything unusable', () => {
    for (const bad of [undefined, null, 'yes', [], { autoCheck: 'no' }, { autoCheck: 1 }]) {
      expect(repairUpdatePrefs(bad)).toEqual(DEFAULT_UPDATE_PREFS)
    }
    expect(DEFAULT_UPDATE_PREFS).toEqual({ autoCheck: true })
  })

  it('drops fields it does not know', () => {
    expect(repairUpdatePrefs({ autoCheck: true, channel: 'beta' })).toEqual({ autoCheck: true })
  })
})

describe('isVersion', () => {
  it('accepts semver with an optional pre-release', () => {
    for (const v of ['2.0.0', '10.20.30', '2.1.0-beta.1', '2.1.0-rc.1+build.5']) {
      expect(isVersion(v)).toBe(true)
    }
  })

  it('refuses anything else', () => {
    for (const v of ['v2.0.0', '2.0', '2.0.0.0', '02.0.0', '', ' 2.0.0', '2.0.0-', 42, null]) {
      expect(isVersion(v)).toBe(false)
    }
  })
})

describe('isNewerVersion', () => {
  it('compares major, minor and patch as numbers', () => {
    expect(isNewerVersion('2.0.1', '2.0.0')).toBe(true)
    expect(isNewerVersion('2.10.0', '2.9.9')).toBe(true)
    expect(isNewerVersion('3.0.0', '2.99.99')).toBe(true)
    expect(isNewerVersion('2.0.0', '2.0.0')).toBe(false)
    expect(isNewerVersion('1.9.9', '2.0.0')).toBe(false)
  })

  it('never offers a pre-release to a stable install', () => {
    expect(isNewerVersion('2.1.0-beta.1', '2.0.0')).toBe(false)
  })

  it('orders pre-releases for a pre-release install', () => {
    expect(isNewerVersion('2.1.0-beta.2', '2.1.0-beta.1')).toBe(true)
    expect(isNewerVersion('2.1.0-beta.10', '2.1.0-beta.9')).toBe(true)
    expect(isNewerVersion('2.1.0', '2.1.0-beta.9')).toBe(true)
    expect(isNewerVersion('2.1.0-beta.1', '2.1.0-alpha.5')).toBe(true)
    expect(isNewerVersion('2.1.0-beta', '2.1.0-beta.1')).toBe(false)
  })

  it('ignores build metadata', () => {
    expect(isNewerVersion('2.0.0+build.2', '2.0.0+build.1')).toBe(false)
  })

  it('is false when either version is not semver', () => {
    expect(isNewerVersion('latest', '2.0.0')).toBe(false)
    expect(isNewerVersion('2.0.1', 'dev')).toBe(false)
  })
})

describe('releasePageUrl', () => {
  it('names the version’s tag on this repository', () => {
    expect(releasePageUrl('2.1.0')).toBe(
      'https://github.com/mrgodhani/raven-reader/releases/tag/v2.1.0'
    )
  })

  it('refuses anything that is not a version, so no other page can be opened', () => {
    expect(() => releasePageUrl('../../evil')).toThrow()
    expect(() => releasePageUrl('2.1.0?x=1')).toThrow()
  })
})
