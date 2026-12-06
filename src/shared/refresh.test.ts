// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { RefreshPrefs } from './types'
import {
  DEFAULT_INTERVAL_MINUTES,
  effectivePrefs,
  isDueAtLaunch,
  nextRunAt,
  parseCron
} from './refresh'

const originalTz = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'America/New_York'
})
afterEach(() => {
  process.env.TZ = 'America/New_York'
})
// Restore for other files sharing the worker.
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})

const interval = (minutes: number): RefreshPrefs => ({
  mode: 'interval',
  intervalMinutes: minutes,
  cron: '0 7 * * *',
  keepRunning: true
})
const cron = (expr: string): RefreshPrefs => ({
  mode: 'cron',
  intervalMinutes: 30,
  cron: expr,
  keepRunning: true
})
const manual: RefreshPrefs = {
  mode: 'manual',
  intervalMinutes: 30,
  cron: '0 7 * * *',
  keepRunning: true
}
const at = (y: number, mo: number, d: number, h = 0, m = 0): Date => new Date(y, mo - 1, d, h, m)

describe('parseCron', () => {
  it('rejects expressions that are not five valid fields', () => {
    expect(parseCron('* * * *')).toBeNull()
    expect(parseCron('60 * * * *')).toBeNull()
    expect(parseCron('a * * * *')).toBeNull()
    expect(parseCron('*/0 * * * *')).toBeNull()
    expect(parseCron('0 7 * * *')).not.toBeNull()
  })
})

describe('nextRunAt', () => {
  it('is null for manual', () => {
    expect(nextRunAt(manual, at(2026, 5, 1), null)).toBeNull()
  })

  it('interval: last run plus N minutes, or now when it never ran', () => {
    const from = at(2026, 5, 1, 10, 0)
    expect(nextRunAt(interval(30), from, at(2026, 5, 1, 9, 50))).toEqual(at(2026, 5, 1, 10, 20))
    expect(nextRunAt(interval(30), from, null)).toEqual(from)
  })

  it('interval: a run that is already overdue is due now, not in the past', () => {
    const from = at(2026, 5, 1, 10, 0)
    expect(nextRunAt(interval(15), from, at(2026, 5, 1, 8, 0))).toEqual(from)
  })

  it('cron: the next match strictly after the given time', () => {
    expect(nextRunAt(cron('0 7 * * *'), at(2026, 5, 1, 6, 59), null)).toEqual(at(2026, 5, 1, 7, 0))
    expect(nextRunAt(cron('0 7 * * *'), at(2026, 5, 1, 7, 0), null)).toEqual(at(2026, 5, 2, 7, 0))
  })

  it('cron: steps, lists and weekday ranges', () => {
    expect(nextRunAt(cron('*/15 * * * *'), at(2026, 5, 1, 10, 1), null)).toEqual(
      at(2026, 5, 1, 10, 15)
    )
    // Friday 2026-05-01 18:00 → next weekday slot is Monday 2026-05-04 07:00
    expect(nextRunAt(cron('0 7,13,19 * * 1-5'), at(2026, 5, 1, 19, 30), null)).toEqual(
      at(2026, 5, 4, 7, 0)
    )
  })

  it('cron: weekday 7 means Sunday', () => {
    // 2026-05-03 is a Sunday
    expect(nextRunAt(cron('0 9 * * 7'), at(2026, 5, 1), null)).toEqual(at(2026, 5, 3, 9, 0))
  })

  it('cron: day of month and weekday both restricted match on either (standard cron)', () => {
    // the 15th, or any Monday: from Fri 2026-05-01 the first match is Mon 2026-05-04
    expect(nextRunAt(cron('0 8 15 * 1'), at(2026, 5, 1, 12), null)).toEqual(at(2026, 5, 4, 8, 0))
  })

  it('cron: month ends and leap days', () => {
    expect(nextRunAt(cron('0 0 31 * *'), at(2026, 4, 30, 12), null)).toEqual(at(2026, 5, 31, 0, 0))
    expect(nextRunAt(cron('0 0 29 2 *'), at(2026, 3, 1), null)).toEqual(at(2028, 2, 29, 0, 0))
  })

  it('cron: a time inside the spring-forward gap is skipped, not invented', () => {
    // New York, 2026-03-08 02:30 does not exist.
    expect(nextRunAt(cron('30 2 * * *'), at(2026, 3, 7, 12), null)).toEqual(at(2026, 3, 9, 2, 30))
  })

  it('cron: a repeated autumn hour fires once', () => {
    const first = nextRunAt(cron('30 1 * * *'), at(2026, 11, 1, 0, 0), null)!
    expect(first.getHours()).toBe(1)
    const after = nextRunAt(cron('30 1 * * *'), first, null)!
    expect(after).toEqual(at(2026, 11, 2, 1, 30))
  })

  it('an invalid cron falls back to the default interval', () => {
    const from = at(2026, 5, 1, 10, 0)
    const last = at(2026, 5, 1, 9, 50)
    expect(nextRunAt(cron('nonsense'), from, last)).toEqual(
      nextRunAt(interval(DEFAULT_INTERVAL_MINUTES), from, last)
    )
  })
})

describe('effectivePrefs', () => {
  it('reports once-worthy fallback only for a broken cron', () => {
    expect(effectivePrefs(cron('nonsense'))).toEqual({
      prefs: expect.objectContaining({
        mode: 'interval',
        intervalMinutes: DEFAULT_INTERVAL_MINUTES
      }),
      fellBack: true
    })
    expect(effectivePrefs(cron('0 7 * * *')).fellBack).toBe(false)
    expect(effectivePrefs(interval(60))).toEqual({ prefs: interval(60), fellBack: false })
    expect(effectivePrefs(interval(0)).prefs.intervalMinutes).toBe(DEFAULT_INTERVAL_MINUTES)
  })
})

describe('isDueAtLaunch', () => {
  it('never for manual', () => {
    expect(isDueAtLaunch(manual, at(2026, 5, 1), null)).toBe(false)
  })

  it('interval: due when never run or when the interval has passed', () => {
    const now = at(2026, 5, 1, 10, 0)
    expect(isDueAtLaunch(interval(30), now, null)).toBe(true)
    expect(isDueAtLaunch(interval(30), now, at(2026, 5, 1, 9, 29))).toBe(true)
    expect(isDueAtLaunch(interval(30), now, at(2026, 5, 1, 9, 31))).toBe(false)
  })

  it('cron: due only if a scheduled time passed since the last run', () => {
    const now = at(2026, 5, 2, 8, 0)
    expect(isDueAtLaunch(cron('0 7 * * *'), now, at(2026, 5, 1, 7, 5))).toBe(true)
    expect(isDueAtLaunch(cron('0 7 * * *'), now, at(2026, 5, 2, 7, 5))).toBe(false)
    expect(isDueAtLaunch(cron('0 7 * * *'), now, null)).toBe(true)
  })
})
