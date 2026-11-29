import { describe, expect, it } from 'vitest'
import { formatAgo, formatDuration, formatListTime, localDayRange, readingMinutes } from './time'

// Saturday 28 November 2026, 10:30 local time
const NOW = new Date(2026, 10, 28, 10, 30)
const at = (d: number, h = 9, m = 14, y = 2026, mo = 10): string =>
  new Date(y, mo, d, h, m).toISOString()

describe('formatListTime', () => {
  it('shows the clock time for items from today', () => {
    expect(formatListTime(at(28, 9, 14), NOW, 'en-GB')).toBe('09:14')
  })

  it('says Yesterday for items from the previous day', () => {
    expect(formatListTime(at(27, 22, 5), NOW, 'en-GB')).toBe('Yesterday')
  })

  it('uses the short weekday within the last week', () => {
    expect(formatListTime(at(26), NOW, 'en-GB')).toBe('Thu')
    expect(formatListTime(at(22), NOW, 'en-GB')).toBe('Sun')
  })

  it('uses day and month for older items this year', () => {
    expect(formatListTime(at(12), NOW, 'en-GB')).toBe('12 Nov')
  })

  it('adds the year for items from another year', () => {
    expect(formatListTime(at(3, 9, 0, 2025, 0), NOW, 'en-GB')).toBe('3 Jan 2025')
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

describe('formatAgo', () => {
  it('describes recent moments in plain words', () => {
    expect(formatAgo(new Date(NOW.getTime() - 20_000), NOW)).toBe('just now')
    expect(formatAgo(new Date(NOW.getTime() - 2 * 60_000), NOW)).toBe('2 min ago')
    expect(formatAgo(new Date(NOW.getTime() - 3 * 3_600_000), NOW)).toBe('3 h ago')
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
