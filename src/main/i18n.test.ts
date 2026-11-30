// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveStartupLocale, readSavedLanguage } from './i18n'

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
