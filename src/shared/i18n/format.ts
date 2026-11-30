import { isolate } from './bidi'

const SIZE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const

export type ListType = 'conjunction' | 'disjunction'

export interface Formatters {
  readonly locale: string
  /** Sorts names for this locale. Matching names is `foldName`'s job, not this. */
  readonly collator: Intl.Collator
  number(value: number, options?: Intl.NumberFormatOptions): string
  /** An empty string for a date that can't be read. */
  date(value: Date | string | number, options: Intl.DateTimeFormatOptions): string
  /** "5 minutes ago", "yesterday": `numeric: 'auto'`. */
  relative(
    value: number,
    unit: Intl.RelativeTimeFormatUnit,
    style?: Intl.RelativeTimeFormatStyle
  ): string
  /** `m:ss`, or `h:mm:ss` from an hour, in the locale's digits. */
  duration(totalSeconds: number): string
  /** Bytes in steps of 1,024, one decimal at most: "512 bytes", "1.5 kB", "5 MB". */
  fileSize(bytes: number): string
  /** "A, B and C"; an item is bidi-isolated when that matters (see `isolate`), so mixed-script names keep their order. */
  list(items: readonly string[], type?: ListType): string
  /** A language's name in `inLocale` (default this locale), capitalised as a menu item. */
  languageName(tag: string, inLocale?: string): string
}

function cached<K, V>(make: (key: K) => V): (key: K) => V {
  const made = new Map<string, V>()
  return (key) => {
    const id = JSON.stringify(key ?? null)
    let value = made.get(id)
    if (value === undefined) {
      value = make(key)
      made.set(id, value)
    }
    return value
  }
}

/**
 * Formatters for one locale, built on the platform's Intl. `dir` is the sentence direction
 * that list items are isolated for. A malformed tag throws a RangeError.
 */
export function createFormatters(locale: string, dir: 'ltr' | 'rtl' = 'ltr'): Formatters {
  const numberFormat = cached(
    (options: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, options)
  )
  const dateFormat = cached(
    (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options)
  )
  const relativeFormat = cached(
    (style: Intl.RelativeTimeFormatStyle) =>
      new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style })
  )
  const listFormat = cached((type: ListType) => new Intl.ListFormat(locale, { type }))
  const displayNames = cached(
    (inLocale: string) => new Intl.DisplayNames([inLocale], { type: 'language' })
  )
  const collator = new Intl.Collator(locale)

  const formatters: Formatters = {
    locale,
    collator,

    number(value, options = {}) {
      return numberFormat(options).format(value)
    },

    date(value, options) {
      const date = value instanceof Date ? value : new Date(value)
      return Number.isNaN(date.getTime()) ? '' : dateFormat(options).format(date)
    },

    relative(value, unit, style = 'long') {
      return relativeFormat(style).format(value, unit)
    },

    duration(totalSeconds) {
      const s = Number.isFinite(totalSeconds) ? Math.max(0, Math.round(totalSeconds)) : 0
      const plain = numberFormat({ useGrouping: false })
      const two = numberFormat({ useGrouping: false, minimumIntegerDigits: 2 })
      const h = Math.floor(s / 3600)
      const m = Math.floor((s % 3600) / 60)
      const sec = two.format(s % 60)
      return h > 0 ? `${plain.format(h)}:${two.format(m)}:${sec}` : `${plain.format(m)}:${sec}`
    },

    fileSize(bytes) {
      let value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0
      let unit = 0
      const last = SIZE_UNITS.length - 1
      while (unit < last && value >= 1024) {
        value /= 1024
        unit++
      }
      // 1,023.96 kB rounds to "1,024 kB", which reads better as "1 MB".
      if (unit > 0 && unit < last && Math.round(value * 10) / 10 >= 1024) {
        value /= 1024
        unit++
      }
      return numberFormat({
        style: 'unit',
        unit: SIZE_UNITS[unit],
        unitDisplay: unit === 0 ? 'long' : 'short',
        maximumFractionDigits: unit === 0 ? 0 : 1
      }).format(value)
    },

    list(items, type = 'conjunction') {
      return listFormat(type).format(items.map((item) => isolate(item, dir)))
    },

    languageName(tag, inLocale = locale) {
      let name: string | undefined
      try {
        name = displayNames(inLocale).of(tag)
      } catch {
        return tag
      }
      if (!name) return tag
      // Several languages write language names in lower case; CLDR capitalises them in menus.
      const [first = ''] = name
      return first.toLocaleUpperCase(inLocale) + name.slice(first.length)
    }
  }
  return formatters
}

/**
 * The case fold for matching names (duplicate folders, OPML folders). It is fixed and
 * ignores every locale, so `Inbox` and `INBOX` match whatever the interface language is.
 */
export function foldName(name: string): string {
  return name.normalize('NFC').toLowerCase()
}
