import { describe, expect, it } from 'vitest'
import { createFormatters } from '@shared/i18n/format'
import type { Translate } from '@shared/i18n/translate'
import { formatAgo, formatDuration, formatListTime } from './time'

const NOW = new Date(2026, 10, 28, 10, 30)
const at = (d: number, h = 9, m = 14): string => new Date(2026, 10, d, h, m).toISOString()

describe('time formats in other languages', () => {
  it('writes list dates in the locale’s order', () => {
    expect(formatListTime(at(12), NOW, 'de')).toBe('12. Nov')
    expect(formatListTime(at(12), NOW, 'ja')).toBe('11月12日')
    expect(formatListTime(at(12), NOW, 'en-US')).toBe('Nov 12')
    expect(formatListTime(at(12), NOW, 'en-GB')).toBe('12 Nov')
  })

  it('takes Yesterday and the relative phrases from the translator', () => {
    const t = ((key: string, params?: { count?: number }) =>
      `${key}:${params?.count ?? ''}`) as unknown as Translate
    expect(formatListTime(at(27), NOW, 'en-GB', { t })).toBe('time.yesterday:')
    const ago = (ms: number): string => formatAgo(new Date(NOW.getTime() - ms), NOW, 'en', { t })
    expect(ago(1000)).toBe('time.justNow:')
    expect(ago(5 * 60_000)).toBe('time.minutesAgo:5')
    expect(ago(3 * 3_600_000)).toBe('time.hoursAgo:3')
  })

  it('uses Arabic digits for ar-EG and the formatter for durations', () => {
    expect(formatListTime(at(28, 9, 14), NOW, 'ar-EG')).toMatch(/[٠-٩]/)
    expect(formatDuration(65, { format: createFormatters('ar-EG') })).toMatch(/[٠-٩]/)
    expect(formatDuration(65)).toBe('1:05')
  })
})
