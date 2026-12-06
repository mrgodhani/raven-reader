import { describe, expect, it } from 'vitest'
import { describeSchedule, validateCron } from './cron'

describe('validateCron', () => {
  it('accepts standard five-field expressions', () => {
    for (const expr of [
      '*/15 * * * *',
      '0 7 * * 1-5',
      '30 6,18 * * *',
      '0 */2 1 * *',
      '0 0 * * 7'
    ]) {
      expect(validateCron(expr), expr).toEqual({ ok: true })
    }
  })

  it('rejects the wrong number of fields', () => {
    expect(validateCron('* * * *')).toEqual({
      ok: false,
      error: 'Use five fields: minute hour day month weekday.'
    })
    expect(validateCron('')).toEqual({
      ok: false,
      error: 'Use five fields: minute hour day month weekday.'
    })
  })

  it('names the field that is out of range', () => {
    expect(validateCron('60 * * * *')).toEqual({
      ok: false,
      error: 'Minute must be between 0 and 59.'
    })
    expect(validateCron('0 24 * * *')).toEqual({
      ok: false,
      error: 'Hour must be between 0 and 23.'
    })
    expect(validateCron('0 0 0 * *')).toEqual({ ok: false, error: 'Day must be between 1 and 31.' })
    expect(validateCron('0 0 * 13 *')).toEqual({
      ok: false,
      error: 'Month must be between 1 and 12.'
    })
    expect(validateCron('0 0 * * 8')).toEqual({
      ok: false,
      error: 'Weekday must be between 0 and 7.'
    })
  })

  it('rejects malformed tokens and zero steps', () => {
    expect(validateCron('*/0 * * * *').ok).toBe(false)
    expect(validateCron('a * * * *').ok).toBe(false)
    expect(validateCron('5-1 * * * *').ok).toBe(false)
  })
})

describe('describeSchedule', () => {
  it('describes interval, custom and manual schedules', () => {
    expect(
      describeSchedule({ mode: 'interval', intervalMinutes: 30, cron: '', keepRunning: true })
    ).toBe('Every 30 minutes')
    expect(
      describeSchedule({ mode: 'interval', intervalMinutes: 60, cron: '', keepRunning: true })
    ).toBe('Every hour')
    expect(
      describeSchedule({ mode: 'interval', intervalMinutes: 360, cron: '', keepRunning: true })
    ).toBe('Every 6 hours')
    expect(
      describeSchedule({
        mode: 'cron',
        intervalMinutes: 30,
        cron: '0 7 * * 1-5',
        keepRunning: true
      })
    ).toBe('Custom schedule (0 7 * * 1-5)')
    expect(
      describeSchedule({ mode: 'manual', intervalMinutes: 30, cron: '', keepRunning: true })
    ).toBe('Manual refresh only')
  })
})
