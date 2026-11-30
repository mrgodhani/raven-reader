// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LOCALES } from '../shared/i18n/locales'
import {
  applyChromiumLanguage,
  chromiumLocale,
  createMainLanguage,
  readPreferredLanguages,
  readSavedLanguage,
  resolveStartupLocale
} from './i18n'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'raven-i18n-'))
  mkdirSync(join(dir, 'raven'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (text: string) => writeFileSync(join(dir, 'raven', 'settings.json'), text)

describe('readSavedLanguage', () => {
  it('reads the saved language synchronously', () => {
    write(JSON.stringify({ language: 'de', theme: 'dark' }))
    expect(readSavedLanguage(dir)).toBe('de')
  })

  it('falls back to system when there is no file', () => {
    expect(readSavedLanguage(dir)).toBe('system')
  })

  it('falls back to system when the file is damaged', () => {
    write('{ not json')
    expect(readSavedLanguage(dir)).toBe('system')
  })

  it('falls back to system for a language Raven doesn’t have, or the wrong type', () => {
    write(JSON.stringify({ language: 'tlh' }))
    expect(readSavedLanguage(dir)).toBe('system')
    write(JSON.stringify({ language: 7 }))
    expect(readSavedLanguage(dir)).toBe('system')
    write('null')
    expect(readSavedLanguage(dir)).toBe('system')
  })

  it('keeps system as system', () => {
    write(JSON.stringify({ language: 'system' }))
    expect(readSavedLanguage(dir)).toBe('system')
  })

  it('treats a pseudo-language as English, since the main process shows real ones only', () => {
    write(JSON.stringify({ language: 'ar-XB' }))
    expect(readSavedLanguage(dir)).toBe('en')
    write(JSON.stringify({ language: 'en-XA' }))
    expect(readSavedLanguage(dir)).toBe('en')
  })
})

describe('resolveStartupLocale', () => {
  it('uses a chosen language as it is', () => {
    expect(resolveStartupLocale('ja', ['de'])).toBe('ja')
  })

  it('resolves system through the OS languages', () => {
    expect(resolveStartupLocale('system', ['de-AT', 'en'])).toBe('de')
    expect(resolveStartupLocale('system', ['pt-PT'])).toBe('pt-BR')
    expect(resolveStartupLocale('system', ['ko-KR'])).toBe('en')
    expect(resolveStartupLocale('system', [])).toBe('en')
  })
})

describe('chromiumLocale', () => {
  it('names the Chromium locale for each of the fifteen languages', () => {
    const names = Object.fromEntries(LOCALES.map(({ code }) => [code, chromiumLocale(code)]))
    expect(names).toEqual({
      ar: 'ar',
      ca: 'ca',
      de: 'de',
      en: 'en-US',
      es: 'es',
      fr: 'fr',
      it: 'it',
      ja: 'ja',
      nl: 'nl',
      pl: 'pl',
      'pt-BR': 'pt-BR',
      ru: 'ru',
      tr: 'tr',
      'zh-CN': 'zh-CN',
      'zh-TW': 'zh-TW'
    })
  })
})

describe('applyChromiumLanguage', () => {
  function fakes(language?: string) {
    const switches: [string, string][] = []
    const env: Record<string, string | undefined> = language ? { LANGUAGE: language } : {}
    return {
      switches,
      env,
      apply: (code: Parameters<typeof applyChromiumLanguage>[0]) =>
        applyChromiumLanguage(code, { appendSwitch: (k, v) => switches.push([k, v ?? '']) }, env)
    }
  }

  it('appends --lang with the resolved language', () => {
    const f = fakes()
    f.apply('pt-BR')
    expect(f.switches).toEqual([['lang', 'pt-BR']])
  })

  it('also overrides LANGUAGE, which Chromium on Linux reads ahead of --lang', () => {
    const f = fakes('de:en')
    f.apply('ja')
    expect(f.env.LANGUAGE).toBe('ja')
    expect(f.switches).toEqual([['lang', 'ja']])
  })

  it('leaves LANGUAGE alone when the OS did not set it', () => {
    const f = fakes()
    f.apply('de')
    expect(f.env.LANGUAGE).toBeUndefined()
  })
})

describe('createMainLanguage', () => {
  it('translates in the current language and follows changes', () => {
    const language = createMainLanguage('en')
    expect(language.t('menu.file')).toBe('File')
    expect(language.set('de')).toBe(true)
    expect(language.t('menu.file')).toBe('Datei')
    expect(language.code()).toBe('de')
  })

  it('reports no change for the same language', () => {
    const language = createMainLanguage('fr')
    expect(language.set('fr')).toBe(false)
    expect(language.set('fr')).toBe(false)
  })

  it('fills placeholders', () => {
    expect(createMainLanguage('en').t('menu.quit', { name: 'X' })).toBe('Quit X')
  })
})

describe('readPreferredLanguages', () => {
  it('returns what the OS reports', () => {
    expect(readPreferredLanguages(() => ['de-AT', 'en'])).toEqual(['de-AT', 'en'])
  })

  it('falls back to no languages if the call throws, so launching never fails on it', () => {
    expect(
      readPreferredLanguages(() => {
        throw new Error('not available yet')
      })
    ).toEqual([])
  })

  it('returns a copy, so later changes to the source can’t alter the captured list', () => {
    const source = ['de']
    const captured = readPreferredLanguages(() => source)
    source.push('fr')
    expect(captured).toEqual(['de'])
  })
})
