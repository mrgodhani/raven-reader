// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { detectInstallKind } from './installKind'

const linux = (
  env: Record<string, string | undefined>,
  isPackaged = true
): ReturnType<typeof detectInstallKind> =>
  detectInstallKind({
    platform: 'linux',
    isPackaged,
    env,
    windowsStore: false,
    hasUpdateConfig: false
  })

describe('detectInstallKind', () => {
  it('finds a packaged macOS app', () => {
    const kind = detectInstallKind({
      platform: 'darwin',
      isPackaged: true,
      env: {},
      windowsStore: false,
      hasUpdateConfig: true
    })
    expect(kind).toBe('mac')
  })

  // `electron-builder --dir` (npm run build:unpack) writes no app-update.yml, so electron-updater
  // could only fail with ENOENT on every check.
  it('treats a macOS build with no update config as unpackaged, so it never checks', () => {
    const kind = detectInstallKind({
      platform: 'darwin',
      isPackaged: true,
      env: {},
      windowsStore: false,
      hasUpdateConfig: false
    })
    expect(kind).toBe('unpackaged')
  })

  it('finds an AppImage by the APPIMAGE variable its runtime sets', () => {
    expect(linux({ APPIMAGE: '/home/r/Apps/raven-reader.AppImage' })).toBe('appimage')
  })

  it('finds a snap by SNAP, before anything else', () => {
    expect(linux({ SNAP: '/snap/raven-reader/x1', APPIMAGE: '/tmp/x.AppImage' })).toBe('snap')
  })

  it('treats every other packaged Linux build as a .deb, which only notifies', () => {
    expect(linux({})).toBe('deb')
  })

  it('ignores an empty APPIMAGE or SNAP', () => {
    expect(linux({ APPIMAGE: '', SNAP: '' })).toBe('deb')
  })

  it('is unpackaged when running from source', () => {
    expect(linux({ APPIMAGE: '/tmp/x.AppImage' }, false)).toBe('unpackaged')
    expect(
      detectInstallKind({
        platform: 'darwin',
        isPackaged: false,
        env: {},
        windowsStore: false,
        hasUpdateConfig: false
      })
    ).toBe('unpackaged')
  })

  it('treats a development build as its platform’s self-updating kind under RAVEN_UPDATE_DEV', () => {
    expect(linux({ RAVEN_UPDATE_DEV: '1' }, false)).toBe('appimage')
    expect(
      detectInstallKind({
        platform: 'darwin',
        isPackaged: false,
        env: { RAVEN_UPDATE_DEV: '1' },
        windowsStore: false,
        hasUpdateConfig: false
      })
    ).toBe('mac')
  })

  it('finds a Microsoft Store install on Windows', () => {
    expect(
      detectInstallKind({
        platform: 'win32',
        isPackaged: true,
        env: {},
        windowsStore: true,
        hasUpdateConfig: false
      })
    ).toBe('store')
  })

  it('treats a packaged Windows build outside the Store as unpackaged', () => {
    expect(
      detectInstallKind({
        platform: 'win32',
        isPackaged: true,
        env: {},
        windowsStore: false,
        hasUpdateConfig: false
      })
    ).toBe('unpackaged')
  })

  it('stays unpackaged on Windows from source, even under RAVEN_UPDATE_DEV', () => {
    expect(
      detectInstallKind({
        platform: 'win32',
        isPackaged: false,
        env: { RAVEN_UPDATE_DEV: '1' },
        windowsStore: false,
        hasUpdateConfig: false
      })
    ).toBe('unpackaged')
  })

  it('refuses a platform Raven does not support', () => {
    expect(() =>
      detectInstallKind({
        platform: 'freebsd',
        isPackaged: true,
        env: {},
        windowsStore: false,
        hasUpdateConfig: false
      })
    ).toThrow(/macOS, Linux and Windows/)
  })
})
