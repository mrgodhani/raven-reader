// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { RefreshPrefs } from './types'
import {
  linuxTraySupported,
  quitWhenLastWindowCloses,
  refreshTicking,
  scheduleActive,
  shouldKeepRunning,
  trayAvailableFor,
  trayImageSpec
} from './refreshPolicy'

const prefs = (over: Partial<RefreshPrefs> = {}): RefreshPrefs => ({
  mode: 'interval',
  intervalMinutes: 30,
  cron: '0 7 * * *',
  keepRunning: true,
  ...over
})

describe('close policy', () => {
  it('keeps running only with a schedule, the setting on and a tray', () => {
    expect(shouldKeepRunning({ prefs: prefs(), trayAvailable: true })).toBe(true)
    expect(shouldKeepRunning({ prefs: prefs({ mode: 'cron' }), trayAvailable: true })).toBe(true)
    expect(shouldKeepRunning({ prefs: prefs({ mode: 'manual' }), trayAvailable: true })).toBe(false)
    expect(shouldKeepRunning({ prefs: prefs({ keepRunning: false }), trayAvailable: true })).toBe(
      false
    )
    expect(shouldKeepRunning({ prefs: prefs(), trayAvailable: false })).toBe(false)
  })

  it('an unusable cron still counts as a schedule, because it falls back to an interval', () => {
    expect(scheduleActive(prefs({ mode: 'cron', cron: 'nonsense' }))).toBe(true)
  })

  it('on Linux the last window closing quits unless Raven is staying for the schedule', () => {
    const base = { platform: 'linux', trayAvailable: true }
    expect(quitWhenLastWindowCloses({ ...base, prefs: prefs() })).toBe(false)
    expect(quitWhenLastWindowCloses({ ...base, prefs: prefs({ mode: 'manual' }) })).toBe(true)
    expect(quitWhenLastWindowCloses({ ...base, prefs: prefs({ keepRunning: false }) })).toBe(true)
    expect(quitWhenLastWindowCloses({ ...base, trayAvailable: false, prefs: prefs() })).toBe(true)
  })

  it('on macOS the app stays alive with no window, as it does today', () => {
    expect(
      quitWhenLastWindowCloses({ platform: 'darwin', trayAvailable: true, prefs: prefs() })
    ).toBe(false)
    expect(
      quitWhenLastWindowCloses({
        platform: 'darwin',
        trayAvailable: true,
        prefs: prefs({ mode: 'manual' })
      })
    ).toBe(false)
  })

  it('the schedule ticks with a window open, and with none only if the reader asked', () => {
    expect(refreshTicking({ prefs: prefs(), windowOpen: true })).toBe(true)
    expect(refreshTicking({ prefs: prefs(), windowOpen: false })).toBe(true)
    expect(refreshTicking({ prefs: prefs({ keepRunning: false }), windowOpen: true })).toBe(true)
    expect(refreshTicking({ prefs: prefs({ keepRunning: false }), windowOpen: false })).toBe(false)
    expect(refreshTicking({ prefs: prefs({ mode: 'manual' }), windowOpen: true })).toBe(false)
  })
})

describe('linuxTraySupported', () => {
  it('is false on plain GNOME, true on Ubuntu, KDE, Xfce and when unknown', () => {
    expect(linuxTraySupported({ XDG_CURRENT_DESKTOP: 'GNOME' })).toBe(false)
    expect(linuxTraySupported({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' })).toBe(true)
    expect(linuxTraySupported({ XDG_CURRENT_DESKTOP: 'KDE' })).toBe(true)
    expect(linuxTraySupported({ XDG_CURRENT_DESKTOP: 'XFCE' })).toBe(true)
    expect(linuxTraySupported({})).toBe(true)
  })
})

describe('trayAvailableFor', () => {
  it('is true on macOS and Windows, follows the desktop on Linux, false elsewhere', () => {
    expect(trayAvailableFor('darwin', {})).toBe(true)
    expect(trayAvailableFor('win32', {})).toBe(true)
    expect(trayAvailableFor('linux', { XDG_CURRENT_DESKTOP: 'GNOME' })).toBe(false)
    expect(trayAvailableFor('linux', { XDG_CURRENT_DESKTOP: 'KDE' })).toBe(true)
    expect(trayAvailableFor('freebsd', {})).toBe(false)
  })
})

describe('trayImageSpec', () => {
  it('uses the .ico unresized on Windows and the png at 18 px elsewhere', () => {
    expect(trayImageSpec('win32')).toEqual({ asset: 'ico', size: null })
    expect(trayImageSpec('darwin')).toEqual({ asset: 'png', size: 18 })
    expect(trayImageSpec('linux')).toEqual({ asset: 'png', size: 18 })
  })
})

describe('win32 close policy', () => {
  it('quits on last window close without a tray, stays with one when scheduled', () => {
    expect(
      quitWhenLastWindowCloses({ platform: 'win32', prefs: prefs(), trayAvailable: false })
    ).toBe(true)
    expect(
      quitWhenLastWindowCloses({ platform: 'win32', prefs: prefs(), trayAvailable: true })
    ).toBe(false)
    expect(
      quitWhenLastWindowCloses({
        platform: 'win32',
        prefs: prefs({ keepRunning: false }),
        trayAvailable: true
      })
    ).toBe(true)
    expect(shouldKeepRunning({ prefs: prefs(), trayAvailable: true })).toBe(true)
  })
})
