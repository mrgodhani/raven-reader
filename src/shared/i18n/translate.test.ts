// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import en from './catalogs/en.json'
import de from './catalogs/de.json'
import {
  createTranslator,
  isPluralForms,
  msg,
  type MessageKey,
  type PartialCatalog,
  type Translate
} from './translate'

const FSI = '\u2068'
const PDI = '\u2069'
const iso = (text: string): string => FSI + text + PDI

type OnMissing = (key: string, locale: string) => void

function english(onMissing?: OnMissing): Translate {
  return createTranslator({ locale: 'en', catalog: en, fallback: en, onMissing })
}

function withCatalog(locale: string, catalog: PartialCatalog, onMissing?: OnMissing): Translate {
  return createTranslator({ locale, catalog, fallback: en, onMissing })
}

/** A plural set whose forms name their own category, so the test sees which one was picked. */
function labelled(...categories: string[]): PartialCatalog {
  const forms = Object.fromEntries(categories.map((c) => [c, `${c} {count}`]))
  return { list: { unreadCount: { other: 'other {count}', ...forms } } }
}

describe('createTranslator: lookup', () => {
  it('returns the string at a dotted key', () => {
    const t = english()
    expect(t('list.markAllRead')).toBe('Mark all as read')
    expect(t('time.yesterday')).toBe('Yesterday')
    expect(t('time.justNow')).toBe('just now')
  })

  it('reads the language’s own catalog', () => {
    const t = createTranslator({ locale: 'de', catalog: de, fallback: en })
    expect(t('list.markAllRead')).toBe(de.list.markAllRead)
    expect(t('list.markAllRead')).not.toBe(en.list.markAllRead)
  })

  it('takes a message descriptor', () => {
    const t = english()
    expect(t(msg('errors.http', { status: '404' }))).toBe('The site answered with HTTP 404.')
    expect(t({ key: 'time.justNow' })).toBe('just now')
  })

  it('builds plain descriptors with msg', () => {
    expect(msg('errors.http', { status: 500 })).toEqual({
      key: 'errors.http',
      params: { status: 500 }
    })
    expect(msg('time.yesterday')).toStrictEqual({ key: 'time.yesterday' })
  })

  it('rejects a malformed locale tag when it is created', () => {
    expect(() => createTranslator({ locale: 'not a tag', catalog: en, fallback: en })).toThrow(
      RangeError
    )
  })
})

describe('createTranslator: interpolation', () => {
  it('leaves plain Latin values unmarked in English', () => {
    const t = english()
    expect(t('language.system', { language: 'Deutsch' })).toBe('System (Deutsch)')
  })

  it('wraps an Arabic-script value in a left-to-right sentence', () => {
    const arabic = 'العربية'
    expect(english()('language.system', { language: arabic })).toBe(`System (${iso(arabic)})`)
  })

  it('wraps every value when the sentence is right-to-left', () => {
    const t = createTranslator({
      locale: 'ar',
      dir: 'rtl',
      catalog: { language: { system: 'لغة النظام ({language})' } },
      fallback: en
    })
    expect(t('language.system', { language: 'English' })).toBe(`لغة النظام (${iso('English')})`)
  })

  it('defaults to left-to-right', () => {
    const t = withCatalog('ar', { language: { system: 'لغة النظام ({language})' } })
    expect(t('language.system', { language: 'English' })).toBe('لغة النظام (English)')
  })

  it('strips bidi controls from a value and isolates it', () => {
    expect(english()('language.system', { language: 'a\u2069b' })).toBe(`System (${iso('ab')})`)
  })

  it('formats number values for the locale, isolating them only in right-to-left', () => {
    const template: PartialCatalog = { errors: { http: 'n={status}' } }
    expect(withCatalog('de', template)('errors.http', { status: 1234.5 })).toBe('n=1.234,5')
    const rtl = (locale: string): Translate =>
      createTranslator({ locale, dir: 'rtl', catalog: template, fallback: en })
    expect(rtl('ar-EG')('errors.http', { status: 1234 })).toBe(`n=${iso('١٬٢٣٤')}`)
    expect(rtl('ar-AE')('errors.http', { status: 1234 })).toBe(`n=${iso('1,234')}`)
  })

  it('keeps string values exactly as given', () => {
    expect(english()('errors.http', { status: '1234' })).toBe('The site answered with HTTP 1234.')
  })

  it('leaves a placeholder with no value as written, and never throws', () => {
    const t = english()
    expect(t('errors.http')).toBe('The site answered with HTTP {status}.')
    expect(t('errors.http', { other: 'x' })).toBe('The site answered with HTTP {status}.')
  })

  it('reports a placeholder with no value once per key and name', () => {
    const onMissing = vi.fn<OnMissing>()
    const t = english(onMissing)
    t('errors.http')
    t('errors.http', { other: 'x' })
    t('errors.http', { status: 500 })
    expect(onMissing.mock.calls).toEqual([['errors.http#status', 'en']])
  })

  it('fills a placeholder used twice and ignores unused params', () => {
    const t = withCatalog('en', { errors: { http: '{status} and {status}' } })
    expect(t('errors.http', { status: 'a', unused: 'b' })).toBe('a and a')
  })

  it('does not read inherited properties as params', () => {
    const t = withCatalog('en', { errors: { http: '{constructor} {toString}' } })
    expect(t('errors.http', {})).toBe('{constructor} {toString}')
  })
})

describe('createTranslator: plurals', () => {
  it('picks all six Arabic categories', () => {
    const t = withCatalog('ar', labelled('zero', 'one', 'two', 'few', 'many'))
    const pick = (count: number): string => t('list.unreadCount', { count })
    expect(pick(0)).toBe(`zero 0`)
    expect(pick(1)).toBe(`one 1`)
    expect(pick(2)).toBe(`two 2`)
    expect(pick(3)).toBe(`few 3`)
    expect(pick(11)).toBe(`many 11`)
    expect(pick(100)).toBe(`other 100`)
  })

  it('formats the count for the locale, isolating Arabic digits', () => {
    const t = withCatalog('ar-EG', labelled('zero', 'one', 'two', 'few', 'many'))
    expect(t('list.unreadCount', { count: 3 })).toBe(`few ${iso('٣')}`)
    expect(t('list.unreadCount', { count: 1234 })).toBe(`many ${iso('١٬٢٣٤')}`)
    expect(t('list.unreadCount', { count: 1000 })).toBe(`other ${iso('١٬٠٠٠')}`)
  })

  it('picks Polish one, few, many and other', () => {
    const t = withCatalog('pl', labelled('one', 'few', 'many'))
    const pick = (count: number): string => t('list.unreadCount', { count })
    expect(pick(1)).toBe(`one 1`)
    expect(pick(2)).toBe(`few 2`)
    expect(pick(5)).toBe(`many 5`)
    expect(pick(22)).toBe(`few 22`)
    expect(pick(25)).toBe(`many 25`)
    expect(pick(1.5)).toBe(`other 1,5`)
  })

  it('picks Russian one, few, many and other', () => {
    const t = withCatalog('ru', labelled('one', 'few', 'many'))
    const pick = (count: number): string => t('list.unreadCount', { count })
    expect(pick(1)).toBe(`one 1`)
    expect(pick(3)).toBe(`few 3`)
    expect(pick(5)).toBe(`many 5`)
    expect(pick(21)).toBe(`one 21`)
    expect(pick(1.5)).toBe(`other 1,5`)
  })

  it('uses other for every Japanese count', () => {
    const t = withCatalog('ja', labelled())
    expect(t('list.unreadCount', { count: 1 })).toBe(`other 1`)
    expect(t('list.unreadCount', { count: 2 })).toBe(`other 2`)
  })

  it('picks English one and other from the real catalog', () => {
    const t = english()
    expect(t('list.unreadCount', { count: 1 })).toBe(`1 unread`)
    expect(t('list.unreadCount', { count: 1200 })).toBe(`1,200 unread`)
  })

  it('falls back to other when the language lacks the category', () => {
    const t = withCatalog('en', labelled())
    expect(t('list.unreadCount', { count: 1 })).toBe(`other 1`)
  })

  it('uses other when there is no numeric count', () => {
    const t = withCatalog('en', labelled('one'))
    expect(t('list.unreadCount')).toBe('other {count}')
    expect(t('list.unreadCount', { count: '1' })).toBe(`other 1`)
  })
})

describe('createTranslator: English fallback', () => {
  it('uses English for a key the language lacks and reports it', () => {
    const onMissing = vi.fn<OnMissing>()
    const t = withCatalog('de', { time: { yesterday: 'Gestern' } }, onMissing)
    expect(t('time.yesterday')).toBe('Gestern')
    expect(onMissing).not.toHaveBeenCalled()
    expect(t('time.justNow')).toBe('just now')
    expect(onMissing).toHaveBeenCalledWith('time.justNow', 'de')
  })

  it('reports each missing key once', () => {
    const onMissing = vi.fn<OnMissing>()
    const t = withCatalog('de', {}, onMissing)
    t('time.justNow')
    t('time.justNow')
    t('time.yesterday')
    expect(onMissing.mock.calls).toEqual([
      ['time.justNow', 'de'],
      ['time.yesterday', 'de']
    ])
  })

  it('falls back without a reporter', () => {
    expect(withCatalog('de', {})('list.markAllRead')).toBe('Mark all as read')
  })

  it('falls back when the language has the wrong shape at a key', () => {
    const broken = JSON.parse('{"time":{"yesterday":{"nested":"x"}}}') as PartialCatalog
    const onMissing = vi.fn<OnMissing>()
    expect(withCatalog('de', broken, onMissing)('time.yesterday')).toBe('Yesterday')
    expect(onMissing).toHaveBeenCalledWith('time.yesterday', 'de')
  })

  it('returns the key itself when no catalog has it', () => {
    const onMissing = vi.fn<OnMissing>()
    const t = english(onMissing)
    // @ts-expect-error: a misspelt key fails `npm run typecheck`
    expect(t('no.such.key')).toBe('no.such.key')
    expect(onMissing).toHaveBeenCalledWith('no.such.key', 'en')
  })

  it('returns the key for a key that names a group, not a message', () => {
    const onMissing = vi.fn<OnMissing>()
    // @ts-expect-error: a group is not a message key
    expect(english(onMissing)('list')).toBe('list')
    expect(onMissing).toHaveBeenCalledWith('list', 'en')
  })
})

describe('typed keys', () => {
  it('accepts every leaf of the English catalog, plural sets included', () => {
    const keys: MessageKey[] = [
      'language.title',
      'language.description',
      'language.system',
      'time.yesterday',
      'time.justNow',
      'list.unreadCount',
      'list.markAllRead',
      'errors.http'
    ]
    const t = english()
    for (const key of keys) expect(t(key)).not.toBe(key)
  })

  it('rejects unknown keys in descriptors too', () => {
    // @ts-expect-error: msg takes message keys only
    expect(msg('no.such.key')).toEqual({ key: 'no.such.key' })
    // @ts-expect-error: a plural category is not a key of its own
    expect(english()('list.unreadCount.one')).toBe('list.unreadCount.one')
  })
})

describe('isPluralForms', () => {
  it('recognises a set of CLDR categories with an other form', () => {
    expect(isPluralForms({ one: 'a', other: 'b' })).toBe(true)
    expect(isPluralForms({ other: 'b' })).toBe(true)
    expect(isPluralForms({ zero: 'a', one: 'b', two: 'c', few: 'd', many: 'e', other: 'f' })).toBe(
      true
    )
  })

  it('rejects anything else', () => {
    expect(isPluralForms({ one: 'a' })).toBe(false)
    expect(isPluralForms({ all: 'a', other: 'b' })).toBe(false)
    expect(isPluralForms({ other: 1 })).toBe(false)
    expect(isPluralForms({ other: { one: 'a' } })).toBe(false)
    expect(isPluralForms('other')).toBe(false)
    expect(isPluralForms(null)).toBe(false)
    expect(isPluralForms(['other'])).toBe(false)
  })
})
