import { describe, expect, it } from 'vitest'
import { formatAgo, formatDateTime, formatDuration, localDayRange, readingMinutes } from './time'

// Saturday 28 November 2026, 10:30 local time
const NOW = new Date(2026, 10, 28, 10, 30)
const at = (d: number, h = 9, m = 14, y = 2026, mo = 10): Date => new Date(y, mo, d, h, m)

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const ago = (ms: number): string => formatAgo(new Date(NOW.getTime() - ms), NOW, 'en-GB')

describe('formatAgo', () => {
  it('says just now under a minute, and for a time ahead of the clock', () => {
    expect(ago(20_000)).toBe('just now')
    expect(ago(-3 * HOUR)).toBe('just now')
  })

  it('counts minutes under an hour', () => {
    expect(ago(2 * MINUTE)).toBe('2 min ago')
    expect(ago(HOUR - 1)).toBe('59 min ago')
  })

  it('counts hours under a day', () => {
    expect(ago(HOUR)).toBe('1h ago')
    expect(ago(15 * HOUR + 40 * MINUTE)).toBe('15h ago')
    expect(ago(DAY - 1)).toBe('23h ago')
  })

  it('counts whole days under a week', () => {
    expect(ago(DAY)).toBe('1 day ago')
    expect(ago(2 * DAY - 1)).toBe('1 day ago')
    expect(ago(2 * DAY)).toBe('2 days ago')
    expect(ago(7 * DAY - 1)).toBe('6 days ago')
  })

  it('gives the day and month from a week on', () => {
    expect(ago(7 * DAY)).toBe('21 Nov')
    expect(formatAgo(at(12), NOW, 'en-GB')).toBe('12 Nov')
  })

  it('adds the year for a date in another year', () => {
    expect(formatAgo(at(3, 9, 0, 2025, 0), NOW, 'en-GB')).toBe('3 Jan 2025')
  })
})

describe('formatDateTime', () => {
  it('gives the weekday, full date and 24-hour time', () => {
    const text = formatDateTime(at(28, 9, 14).toISOString(), 'en-GB')
    expect(text).toContain('Saturday')
    expect(text).toContain('28 November 2026')
    expect(text).toContain('09:14')
  })
})

describe('readingMinutes', () => {
  it('estimates at 230 words per minute, rounding up', () => {
    const words = Array.from({ length: 460 }, () => 'word').join(' ')
    expect(readingMinutes(`<p>${words}</p>`)).toBe(2)
    expect(readingMinutes(`<p>${words} extra</p>`)).toBe(3)
  })

  it('never reports less than one minute', () => {
    expect(readingMinutes('<p>Short.</p>')).toBe(1)
    expect(readingMinutes('')).toBe(1)
  })
})

describe('formatDuration', () => {
  it('formats minutes and seconds', () => {
    expect(formatDuration(65)).toBe('1:05')
    expect(formatDuration(2892)).toBe('48:12')
  })

  it('adds hours when needed', () => {
    expect(formatDuration(3723)).toBe('1:02:03')
  })
})

describe('localDayRange', () => {
  it('spans the local calendar day around the given time', () => {
    const now = new Date(2026, 10, 29, 15, 30)
    const { from, to } = localDayRange(now)
    expect(new Date(from).getTime()).toBe(new Date(2026, 10, 29).getTime())
    expect(new Date(to).getTime()).toBe(new Date(2026, 10, 30).getTime())
    expect(from.endsWith('Z') && to.endsWith('Z')).toBe(true)
  })

  it('includes midnight and excludes the next midnight', () => {
    const { from, to } = localDayRange(new Date(2026, 10, 29, 0, 0))
    expect(new Date(2026, 10, 29).toISOString() >= from).toBe(true)
    expect(new Date(2026, 10, 30).toISOString() >= to).toBe(true)
    expect(new Date(2026, 10, 29, 23, 59, 59).toISOString() < to).toBe(true)
  })
})
