// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { LOCALES, isLocaleCode, localeInfo } from './locales'
import { formattingLocale, resolveSystemLocale } from './resolve'

describe('LOCALES', () => {
  it('lists the 15 languages in picker order', () => {
    expect(LOCALES.map((l) => l.code)).toEqual([
      'ca',
      'de',
      'en',
      'es',
      'fr',
      'it',
      'nl',
      'pl',
      'pt-BR',
      'tr',
      'ru',
      'ar',
      'ja',
      'zh-CN',
      'zh-TW'
    ])
  })

  it('has unique codes and the exact endonyms', () => {
    expect(new Set(LOCALES.map((l) => l.code)).size).toBe(15)
    expect(LOCALES.map((l) => l.endonym)).toEqual([
      'Català',
      'Deutsch',
      'English',
      'Español',
      'Français',
      'Italiano',
      'Nederlands',
      'Polski',
      'Português (Brasil)',
      'Türkçe',
      'Русский',
      'العربية',
      '日本語',
      '简体中文',
      '繁體中文'
    ])
  })

  it('makes only Arabic right-to-left', () => {
    expect(LOCALES.filter((l) => l.dir === 'rtl').map((l) => l.code)).toEqual(['ar'])
  })

  it('assigns scripts', () => {
    expect(localeInfo('ru').script).toBe('cyrillic')
    expect(localeInfo('ar').script).toBe('arabic')
    expect(localeInfo('ja').script).toBe('cjk')
    expect(localeInfo('zh-TW').script).toBe('cjk')
    expect(localeInfo('de').script).toBe('latin')
  })

  it('uses script tags for Chinese name tags and the code elsewhere', () => {
    expect(localeInfo('zh-CN').nameTag).toBe('zh-Hans')
    expect(localeInfo('zh-TW').nameTag).toBe('zh-Hant')
    expect(localeInfo('pt-BR').nameTag).toBe('pt-BR')
    expect(localeInfo('de').nameTag).toBe('de')
  })

  it('has name tags Intl.DisplayNames accepts', () => {
    const names = new Intl.DisplayNames(['en'], { type: 'language' })
    for (const l of LOCALES) expect(typeof names.of(l.nameTag)).toBe('string')
  })

  it('recognises locale codes', () => {
    for (const l of LOCALES) expect(isLocaleCode(l.code)).toBe(true)
    expect(isLocaleCode('pt-br')).toBe(false)
    expect(isLocaleCode('pt')).toBe(false)
    expect(isLocaleCode('system')).toBe(false)
    expect(isLocaleCode('')).toBe(false)
    expect(isLocaleCode(undefined)).toBe(false)
    expect(isLocaleCode(42)).toBe(false)
  })
})

describe('resolveSystemLocale', () => {
  it.each(LOCALES.map((l) => l.code))('matches the exact code %s', (code) => {
    expect(resolveSystemLocale([code])).toBe(code)
  })

  it.each([
    [['pt-PT'], 'pt-BR'],
    [['pt'], 'pt-BR'],
    [['zh-HK'], 'zh-TW'],
    [['zh-MO'], 'zh-TW'],
    [['zh-TW'], 'zh-TW'],
    [['zh-Hant'], 'zh-TW'],
    [['zh-Hant-TW'], 'zh-TW'],
    [['zh-Hant-HK'], 'zh-TW'],
    [['zh-Hans-CN'], 'zh-CN'],
    [['zh-Hans'], 'zh-CN'],
    [['zh-SG'], 'zh-CN'],
    [['zh-CN'], 'zh-CN'],
    [['zh'], 'zh-CN'],
    [['ko-KR'], 'en'],
    [['de-AT'], 'de'],
    [['en-GB'], 'en'],
    [['es-419'], 'es'],
    [['ar-EG'], 'ar'],
    [['ja-JP'], 'ja']
  ])('maps %j to %s', (preferred, expected) => {
    expect(resolveSystemLocale(preferred)).toBe(expected)
  })

  it('skips unsupported tags and keeps walking', () => {
    expect(resolveSystemLocale(['eu-ES', 'es-ES'])).toBe('es')
  })

  it('honours preference order', () => {
    expect(resolveSystemLocale(['fr-CA', 'de-DE', 'en-US'])).toBe('fr')
    expect(resolveSystemLocale(['ko-KR', 'zh-HK', 'en'])).toBe('zh-TW')
  })

  it('accepts underscores and any case', () => {
    expect(resolveSystemLocale(['pt_BR'])).toBe('pt-BR')
    expect(resolveSystemLocale(['PT-pt'])).toBe('pt-BR')
    expect(resolveSystemLocale(['zh_Hant_TW'])).toBe('zh-TW')
    expect(resolveSystemLocale(['ZH-hans-cn'])).toBe('zh-CN')
    expect(resolveSystemLocale(['DE_at'])).toBe('de')
  })

  it('falls back to English for nothing usable', () => {
    expect(resolveSystemLocale([])).toBe('en')
    expect(resolveSystemLocale(['ko-KR', 'sv'])).toBe('en')
  })

  it('never throws on garbage', () => {
    expect(resolveSystemLocale(['', 'x', '!!', '---', '_', ' '])).toBe('en')
    expect(resolveSystemLocale(['!!', 'fr'])).toBe('fr')
  })
})

describe('formattingLocale', () => {
  it('keeps a regional tag with the interface language', () => {
    expect(formattingLocale('en', ['en-GB', 'de'])).toBe('en-GB')
    expect(formattingLocale('ar', ['ar-EG'])).toBe('ar-EG')
    expect(formattingLocale('ar', ['ar-AE'])).toBe('ar-AE')
  })

  it('falls back to the interface code when no language matches', () => {
    expect(formattingLocale('en', ['de-DE'])).toBe('en')
    expect(formattingLocale('de', ['en-US'])).toBe('de')
    expect(formattingLocale('de', [])).toBe('de')
  })

  it('takes the first matching tag', () => {
    expect(formattingLocale('en', ['de-DE', 'en-AU', 'en-GB'])).toBe('en-AU')
  })

  it('normalises casing and underscores', () => {
    expect(formattingLocale('en', ['en_gb'])).toBe('en-GB')
    expect(formattingLocale('ar', ['AR-eg'])).toBe('ar-EG')
  })

  it('ignores garbage', () => {
    expect(formattingLocale('en', ['', '!!', 'en-GB'])).toBe('en-GB')
    expect(formattingLocale('en', ['!!'])).toBe('en')
  })

  it('returns the interface code for Chinese and Portuguese', () => {
    expect(formattingLocale('zh-TW', ['zh-HK'])).toBe('zh-TW')
    expect(formattingLocale('zh-CN', ['zh-SG'])).toBe('zh-CN')
    expect(formattingLocale('pt-BR', ['pt-PT'])).toBe('pt-BR')
  })

  it('returns tags Intl accepts', () => {
    for (const l of LOCALES) {
      expect(() => new Intl.NumberFormat(formattingLocale(l.code, [l.code]))).not.toThrow()
    }
  })
})
