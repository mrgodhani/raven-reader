// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_REFRESH_PREFS,
  parseRefreshPrefs,
  readSavedRefreshPrefs,
  repairRefreshPrefs
} from './prefs'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function userData(settings?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'raven-prefs-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'raven'))
  if (settings !== undefined) writeFileSync(join(dir, 'raven', 'settings.json'), settings)
  return dir
}

describe('repairRefreshPrefs', () => {
  it('keeps good values', () => {
    const good = { mode: 'cron', intervalMinutes: 60, cron: '0 8 * * 1-5', keepRunning: false }
    expect(repairRefreshPrefs(good)).toEqual(good)
  })

  it('repairs one bad field without losing the others', () => {
    expect(
      repairRefreshPrefs({
        mode: 'sometimes',
        intervalMinutes: 15,
        cron: '*/5 * * * *',
        keepRunning: false
      })
    ).toEqual({ mode: 'interval', intervalMinutes: 15, cron: '*/5 * * * *', keepRunning: false })
    expect(
      repairRefreshPrefs({ ...DEFAULT_REFRESH_PREFS, intervalMinutes: -5 }).intervalMinutes
    ).toBe(30)
    expect(
      repairRefreshPrefs({ ...DEFAULT_REFRESH_PREFS, intervalMinutes: 1e9 }).intervalMinutes
    ).toBe(30)
    expect(
      repairRefreshPrefs({ ...DEFAULT_REFRESH_PREFS, intervalMinutes: NaN }).intervalMinutes
    ).toBe(30)
    expect(repairRefreshPrefs({ ...DEFAULT_REFRESH_PREFS, cron: 'x'.repeat(500) }).cron).toBe(
      '0 7 * * *'
    )
    expect(repairRefreshPrefs({ ...DEFAULT_REFRESH_PREFS, keepRunning: 'yes' }).keepRunning).toBe(
      true
    )
  })

  it('turns anything that is not an object into the defaults', () => {
    for (const v of [null, undefined, 5, 'x', []])
      expect(repairRefreshPrefs(v)).toEqual(DEFAULT_REFRESH_PREFS)
  })
})

describe('parseRefreshPrefs (from the renderer)', () => {
  it('refuses what is not an object', () => {
    for (const v of [null, undefined, 5, 'x', []]) expect(() => parseRefreshPrefs(v)).toThrow()
  })
  it('accepts an object and repairs it', () => {
    expect(parseRefreshPrefs({ mode: 'manual' }).mode).toBe('manual')
  })
})

describe('readSavedRefreshPrefs', () => {
  it('reads the saved schedule', () => {
    const dir = userData(
      JSON.stringify({
        refresh: { mode: 'manual', intervalMinutes: 120, cron: '0 9 * * *', keepRunning: false }
      })
    )
    expect(readSavedRefreshPrefs(dir)).toEqual({
      mode: 'manual',
      intervalMinutes: 120,
      cron: '0 9 * * *',
      keepRunning: false
    })
  })
  it('uses the defaults for a missing, damaged or incomplete file', () => {
    expect(readSavedRefreshPrefs(userData())).toEqual(DEFAULT_REFRESH_PREFS)
    expect(readSavedRefreshPrefs(userData('{not json'))).toEqual(DEFAULT_REFRESH_PREFS)
    expect(readSavedRefreshPrefs(userData('{}'))).toEqual(DEFAULT_REFRESH_PREFS)
    expect(readSavedRefreshPrefs(userData('{"refresh":{"mode":"manual"}}')).mode).toBe('manual')
  })
})
