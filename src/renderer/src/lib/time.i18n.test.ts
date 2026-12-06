import { describe, expect, it } from 'vitest'
import { createFormatters } from '@shared/i18n/format'
import type { Translate } from '@shared/i18n/translate'
import { formatAgo, formatDateTime, formatDuration } from './time'

const NOW = new Date(2026, 10, 28, 10, 30)
const at = (d: number, h = 9, m = 14): Date => new Date(2026, 10, d, h, m)

describe('time formats in other languages', () => {
  it('writes dates from a week on in the locale’s order', () => {
    expect(formatAgo(at(12), NOW, 'de')).toBe('12. Nov')
    expect(formatAgo(at(12), NOW, 'ja')).toBe('11月12日')
    expect(formatAgo(at(12), NOW, 'en-US')).toBe('Nov 12')
    expect(formatAgo(at(12), NOW, 'en-GB')).toBe('12 Nov')
  })

  it('takes every relative phrase from the translator', () => {
    const t = ((key: string, params?: { count?: number }) =>
      `${key}:${params?.count ?? ''}`) as unknown as Translate
    const ago = (ms: number): string => formatAgo(new Date(NOW.getTime() - ms), NOW, 'en', { t })
    expect(ago(1000)).toBe('time.justNow:')
    expect(ago(5 * 60_000)).toBe('time.minutesAgo:5')
    expect(ago(3 * 3_600_000)).toBe('time.hoursAgo:3')
    expect(ago(3 * 86_400_000)).toBe('time.daysAgo:3')
  })

  it('uses Arabic digits for ar-EG and the formatter for durations', () => {
    expect(formatAgo(at(12), NOW, 'ar-EG')).toMatch(/[٠-٩]/)
    expect(formatDateTime(at(28).toISOString(), 'ar-EG')).toMatch(/[٠-٩]/)
    expect(formatDuration(65, { format: createFormatters('ar-EG') })).toMatch(/[٠-٩]/)
    expect(formatDuration(65)).toBe('1:05')
  })

  it('writes the exact time in the locale’s words', () => {
    expect(formatDateTime(at(28).toISOString(), 'de')).toContain('Samstag')
  })
})
