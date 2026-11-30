import en from '@shared/i18n/catalogs/en.json'
import { createFormatters, type Formatters } from '@shared/i18n/format'
import { createTranslator, type Translate } from '@shared/i18n/translate'

const DAY = 86_400_000

/** What the time formats need from the interface language. Both default to English. */
export interface TimeI18n {
  readonly t?: Translate
  readonly format?: Pick<Formatters, 'duration'>
}

const englishT: Translate = createTranslator({ locale: 'en', catalog: en, fallback: en })
const englishFormat = createFormatters('en')

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** Compact time for an article-list row: 09:14, Yesterday, Thu, 12 Nov, 3 Jan 2025. */
export function formatListTime(
  iso: string,
  now: Date = new Date(),
  locale?: string,
  { t = englishT }: TimeI18n = {}
): string {
  const date = new Date(iso)
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY)
  if (days <= 0) {
    return new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(date)
  }
  if (days === 1) return t('time.yesterday')
  if (days < 7) return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date)
  const opts: Intl.DateTimeFormatOptions =
    date.getFullYear() === now.getFullYear()
      ? { day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short', year: 'numeric' }
  return new Intl.DateTimeFormat(locale, opts).format(date).replace(/\.$/, '')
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

export function formatAgo(
  date: Date,
  now: Date = new Date(),
  locale?: string,
  i18n: TimeI18n = {}
): string {
  const { t = englishT } = i18n
  const diff = now.getTime() - date.getTime()
  if (diff < 60_000) return t('time.justNow')
  if (diff < 3_600_000) return t('time.minutesAgo', { count: Math.floor(diff / 60_000) })
  if (diff < DAY) return t('time.hoursAgo', { count: Math.floor(diff / 3_600_000) })
  return formatListTime(date.toISOString(), now, locale, i18n)
}
