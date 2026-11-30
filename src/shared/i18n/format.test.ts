// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createFormatters, foldName } from './format'
import { LOCALES } from './locales'

const FSI = '\u2068'
const PDI = '\u2069'
const iso = (text: string): string => FSI + text + PDI

// Thursday 12 November 2026, 09:14 UTC
const NOV_12 = '2026-11-12T09:14:00Z'
const UTC = { timeZone: 'UTC' } as const

describe('createFormatters', () => {
  it('keeps the locale it was made for', () => {
    expect(createFormatters('en-GB').locale).toBe('en-GB')
  })

  it('rejects a malformed locale tag', () => {
    expect(() => createFormatters('not a tag')).toThrow(RangeError)
  })
})

describe('number', () => {
  it('follows the locale’s separators and digits', () => {
    expect(createFormatters('en').number(1234.5)).toBe('1,234.5')
    expect(createFormatters('de').number(1234.5)).toBe('1.234,5')
    expect(createFormatters('ja').number(1234)).toBe('1,234')
  })

  it('uses Arabic-Indic digits in ar-EG and Western digits in ar-AE and plain ar', () => {
    expect(createFormatters('ar-EG').number(1234)).toBe('١٬٢٣٤')
    expect(createFormatters('ar-AE').number(1234)).toBe('1,234')
    expect(createFormatters('ar').number(1234)).toBe('1,234')
  })

  it('passes options through', () => {
    expect(createFormatters('en').number(0.25, { style: 'percent' })).toBe('25%')
    expect(createFormatters('de').number(0.25, { style: 'percent' })).toBe('25 %')
    expect(createFormatters('en').number(1234, { useGrouping: false })).toBe('1234')
  })
})

describe('date', () => {
  const listDate = { day: 'numeric', month: 'short', ...UTC } as const
  const longDate = {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    ...UTC
  } as const

  it('orders a list date by locale', () => {
    expect(createFormatters('de').date(NOV_12, listDate)).toBe('12. Nov.')
    expect(createFormatters('ja').date(NOV_12, listDate)).toBe('11月12日')
    expect(createFormatters('en-US').date(NOV_12, listDate)).toBe('Nov 12')
    expect(createFormatters('en-GB').date(NOV_12, listDate)).toBe('12 Nov')
    expect(createFormatters('ar-EG').date(NOV_12, listDate)).toBe('١٢ نوفمبر')
  })

  it('writes a long date by locale', () => {
    expect(createFormatters('en-US').date(NOV_12, longDate)).toBe('Thursday, November 12, 2026')
    expect(createFormatters('de').date(NOV_12, longDate)).toBe('Donnerstag, 12. November 2026')
    expect(createFormatters('ja').date(NOV_12, longDate)).toBe('2026年11月12日木曜日')
  })

  it('takes a Date, an ISO string or a timestamp', () => {
    const f = createFormatters('en-GB')
    const opts = { hour: '2-digit', minute: '2-digit', hour12: false, ...UTC } as const
    expect(f.date(new Date(NOV_12), opts)).toBe('09:14')
    expect(f.date(NOV_12, opts)).toBe('09:14')
    expect(f.date(Date.parse(NOV_12), opts)).toBe('09:14')
  })

  it('gives an empty string for a date that can’t be read', () => {
    expect(createFormatters('en').date('not a date', listDate)).toBe('')
    expect(createFormatters('en').date(Number.NaN, listDate)).toBe('')
  })
})

describe('relative', () => {
  it('says past times in words, with numeric auto', () => {
    const en = createFormatters('en')
    expect(en.relative(-5, 'minute')).toBe('5 minutes ago')
    expect(en.relative(-3, 'hour')).toBe('3 hours ago')
    expect(en.relative(-1, 'day')).toBe('yesterday')
    expect(en.relative(0, 'second')).toBe('now')
  })

  it('follows the locale', () => {
    expect(createFormatters('de').relative(-3, 'hour')).toBe('vor 3 Stunden')
    expect(createFormatters('ar-EG').relative(-5, 'minute')).toBe('قبل ٥ دقائق')
    expect(createFormatters('ja').relative(-1, 'day')).toBe('昨日')
  })

  it('takes a shorter style', () => {
    expect(createFormatters('en').relative(-5, 'minute', 'narrow')).toBe('5m ago')
  })
})

describe('duration', () => {
  it('writes m:ss under an hour and h:mm:ss from an hour', () => {
    const f = createFormatters('en')
    expect(f.duration(0)).toBe('0:00')
    expect(f.duration(65)).toBe('1:05')
    expect(f.duration(59.6)).toBe('1:00')
    expect(f.duration(3725)).toBe('1:02:05')
    expect(f.duration(36_000)).toBe('10:00:00')
  })

  it('treats negative and unreadable lengths as zero', () => {
    const f = createFormatters('en')
    expect(f.duration(-5)).toBe('0:00')
    expect(f.duration(Number.NaN)).toBe('0:00')
    expect(f.duration(Number.POSITIVE_INFINITY)).toBe('0:00')
  })

  it('writes the digits for the locale', () => {
    expect(createFormatters('ar-EG').duration(3725)).toBe('١:٠٢:٠٥')
    expect(createFormatters('ar-AE').duration(65)).toBe('1:05')
    expect(createFormatters('de').duration(65)).toBe('1:05')
  })
})

describe('fileSize', () => {
  it('chooses the unit, in steps of 1,024, with one decimal at most', () => {
    const f = createFormatters('en')
    expect(f.fileSize(0)).toBe('0 bytes')
    expect(f.fileSize(1)).toBe('1 byte')
    expect(f.fileSize(512)).toBe('512 bytes')
    expect(f.fileSize(1536)).toBe('1.5 kB')
    expect(f.fileSize(5 * 1024 * 1024)).toBe('5 MB')
    expect(f.fileSize(1.25 * 1024 ** 3)).toBe('1.3 GB')
    expect(f.fileSize(3 * 1024 ** 4)).toBe('3,072 GB')
  })

  it('moves up a unit when rounding reaches 1,024', () => {
    expect(createFormatters('en').fileSize(1024 * 1024 - 1)).toBe('1 MB')
  })

  it('treats negative and unreadable sizes as zero', () => {
    expect(createFormatters('en').fileSize(-1)).toBe('0 bytes')
    expect(createFormatters('en').fileSize(Number.NaN)).toBe('0 bytes')
  })

  it('follows the locale', () => {
    expect(createFormatters('de').fileSize(1536)).toBe('1,5 kB')
    expect(createFormatters('ar-EG').fileSize(512)).toBe('٥١٢ بايت')
  })
})

describe('list', () => {
  it('joins Latin items with the locale’s conjunction, with no marks in ltr', () => {
    expect(createFormatters('en').list(['A', 'B', 'C'])).toBe('A, B, and C')
    expect(createFormatters('de').list(['A', 'B', 'C'])).toBe('A, B und C')
    expect(createFormatters('ja').list(['A', 'B', 'C'])).toBe('A、B、C')
  })

  it('isolates each item in a right-to-left sentence', () => {
    expect(createFormatters('en', 'rtl').list(['A', 'B', 'C'])).toBe(
      `${iso('A')}, ${iso('B')}, and ${iso('C')}`
    )
  })

  it('isolates an Arabic item in a left-to-right sentence, and only that item', () => {
    expect(createFormatters('en').list(['A', 'العربية'])).toBe(`A and ${iso('العربية')}`)
  })

  it('takes a disjunction', () => {
    expect(createFormatters('en').list(['A', 'B'], 'disjunction')).toBe('A or B')
    expect(createFormatters('de').list(['A', 'B'], 'disjunction')).toBe('A oder B')
  })

  it('handles one item and none', () => {
    expect(createFormatters('en').list(['A'])).toBe('A')
    expect(createFormatters('en', 'rtl').list(['A'])).toBe(iso('A'))
    expect(createFormatters('en').list([])).toBe('')
  })
})

describe('languageName', () => {
  it('names a language in the formatter’s locale', () => {
    expect(createFormatters('en').languageName('de')).toBe('German')
    expect(createFormatters('en').languageName('zh-Hant')).toBe('Traditional Chinese')
    expect(createFormatters('ja').languageName('de')).toBe('ドイツ語')
  })

  it('names it in another locale when asked', () => {
    expect(createFormatters('en').languageName('de', 'de')).toBe('Deutsch')
  })

  it('capitalises the first letter, as a menu item does', () => {
    expect(createFormatters('fr').languageName('de')).toBe('Allemand')
    expect(createFormatters('ru').languageName('de')).toBe('Немецкий')
    expect(createFormatters('es').languageName('ja')).toBe('Japonés')
  })

  it('gives each of the 15 its endonym when named in itself', () => {
    for (const l of LOCALES) {
      expect(createFormatters(l.code).languageName(l.nameTag)).toBe(l.endonym)
    }
  })

  it('returns a tag it can’t name unchanged', () => {
    expect(createFormatters('en').languageName('not a tag')).toBe('not a tag')
  })
})

describe('collator', () => {
  it('sorts by the locale, not by code unit', () => {
    // By code unit this would be Banana, apple, zebra, Äpfel.
    const names = ['zebra', 'Banana', 'Äpfel', 'apple']
    expect([...names].sort(createFormatters('de').collator.compare)).toEqual([
      'Äpfel',
      'apple',
      'Banana',
      'zebra'
    ])
  })

  it('is made for the locale', () => {
    expect(createFormatters('tr').collator.resolvedOptions().locale).toBe('tr')
  })
})

describe('foldName', () => {
  it('matches names that differ only in case', () => {
    expect(foldName('INBOX')).toBe(foldName('inbox'))
    expect(foldName('Inbox')).toBe('inbox')
  })

  it('matches composed and decomposed accents', () => {
    expect(foldName('Café')).toBe(foldName('CAFÉ'))
  })

  it('folds the same way when the default locale is Turkish', () => {
    const samples = ['INBOX', 'Inbox', 'ISTANBUL', 'İstanbul', 'ıi', 'Straße']
    const before = samples.map(foldName)

    // A Turkish launch locale makes the locale-sensitive case functions use Turkish rules.
    const lower = String.prototype.toLocaleLowerCase
    const upper = String.prototype.toLocaleUpperCase
    vi.spyOn(String.prototype, 'toLocaleLowerCase').mockImplementation(function (
      this: string,
      locales?: Intl.LocalesArgument
    ) {
      return lower.call(this, locales ?? 'tr')
    })
    vi.spyOn(String.prototype, 'toLocaleUpperCase').mockImplementation(function (
      this: string,
      locales?: Intl.LocalesArgument
    ) {
      return upper.call(this, locales ?? 'tr')
    })
    vi.stubEnv('LANG', 'tr_TR.UTF-8')
    try {
      expect('I'.toLocaleLowerCase()).toBe('ı')
      expect(samples.map(foldName)).toEqual(before)
      expect(foldName('INBOX')).toBe('inbox')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
