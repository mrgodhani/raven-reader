import en from '@shared/i18n/catalogs/en.json'
import { createFormatters, type Formatters } from '@shared/i18n/format'
import { createTranslator, type Translate } from '@shared/i18n/translate'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY

/** What the time formats need from the interface language. Both default to English. */
export interface TimeI18n {
  readonly t?: Translate
  readonly format?: Pick<Formatters, 'duration'>
}

const englishT: Translate = createTranslator({ locale: 'en', catalog: en, fallback: en })
const englishFormat = createFormatters('en')

const SHORT_DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
const SHORT_DATE_YEAR: Intl.DateTimeFormatOptions = { ...SHORT_DATE, year: 'numeric' }
const DATE_TIME: Intl.DateTimeFormatOptions = {
  dateStyle: 'full',
  timeStyle: 'short',
  hourCycle: 'h23'
}

// Building a formatter costs far more than using one, and the list re-formats every row's time
// once a minute: about 34 ms for 1,000 rows when each builds its own, under 1 ms when they share.
const dateFormats = new Map<string, Intl.DateTimeFormat>()
function dateFormat(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`
  let format = dateFormats.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options)
    dateFormats.set(key, format)
  }
  return format
}

/** 12 Nov, or 3 Jan 2025 in another year. A trailing period ("12. Nov.") is dropped. */
function shortDate(date: Date, now: Date, locale?: string): string {
  const options = date.getFullYear() === now.getFullYear() ? SHORT_DATE : SHORT_DATE_YEAR
  return dateFormat(locale, options).format(date).replace(/\.$/, '')
}

/**
 * How long ago, for list rows and "Updated …" lines: just now, 12 min ago, 15h ago, 1 day ago,
 * up to six days; from a week on, the date (12 Nov, 3 Jan 2025). A time ahead of the clock is
 * "just now".
 */
export function formatAgo(
  date: Date,
  now: Date = new Date(),
  locale?: string,
  { t = englishT }: TimeI18n = {}
): string {
  const diff = now.getTime() - date.getTime()
  if (diff < MINUTE) return t('time.justNow')
  if (diff < HOUR) return t('time.minutesAgo', { count: Math.floor(diff / MINUTE) })
  if (diff < DAY) return t('time.hoursAgo', { count: Math.floor(diff / HOUR) })
  if (diff < WEEK) return t('time.daysAgo', { count: Math.floor(diff / DAY) })
  return shortDate(date, now, locale)
}

/** The exact moment behind a relative time, for its tooltip: weekday, full date, 24-hour time. */
export function formatDateTime(iso: string, locale?: string): string {
  return dateFormat(locale, DATE_TIME).format(new Date(iso))
}

/** Long date for the reading pane header. */
export function formatLongDate(iso: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(new Date(iso))
}

export { readingMinutes } from '@shared/articles'

/** The local calendar day containing `now`, as UTC instants: from midnight up to the next one. */
export function localDayRange(now: Date): { from: string; to: string } {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return { from: from.toISOString(), to: to.toISOString() }
}

export function formatDuration(
  totalSeconds: number,
  { format = englishFormat }: TimeI18n = {}
): string {
  return format.duration(totalSeconds)
}
