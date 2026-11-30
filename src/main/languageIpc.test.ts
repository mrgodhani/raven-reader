// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../shared/i18n/locales'
import { createLanguageHandlers } from './languageIpc'

afterEach(() => vi.restoreAllMocks())

describe('preferredLanguages', () => {
  it('passes the provider list through, most preferred first', () => {
    const h = createLanguageHandlers({ preferred: () => ['de-AT', 'en'] })
    expect(h.preferredLanguages()).toEqual(['de-AT', 'en'])
  })

  it('returns a copy, not the provider array', () => {
    const source = ['de', 'en']
    const result = createLanguageHandlers({ preferred: () => source }).preferredLanguages()
    expect(result).not.toBe(source)
    result.push('fr')
    expect(source).toEqual(['de', 'en'])
  })

  it('drops entries that are not non-empty strings', () => {
    const preferred = () => ['de', '', 42, null, undefined, {}, 'en'] as unknown as string[]
    expect(createLanguageHandlers({ preferred }).preferredLanguages()).toEqual(['de', 'en'])
  })

  it('caps the list at 20 entries', () => {
    const many = Array.from({ length: 50 }, (_, i) => `l${i}`)
    const result = createLanguageHandlers({ preferred: () => many }).preferredLanguages()
    expect(result).toHaveLength(20)
    expect(result[0]).toBe('l0')
  })

  it('logs and returns an empty list when the provider throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = createLanguageHandlers({
      preferred: () => {
        throw new Error('no os')
      }
    })
    expect(h.preferredLanguages()).toEqual([])
    expect(error).toHaveBeenCalledTimes(1)
  })
})

describe('setLanguage', () => {
  it.each(LOCALES.map((l) => l.code))('accepts %s and reports it once', (code) => {
    const onLanguage = vi.fn()
    createLanguageHandlers({ preferred: () => [], onLanguage }).setLanguage(code)
    expect(onLanguage).toHaveBeenCalledTimes(1)
    expect(onLanguage).toHaveBeenCalledWith(code)
  })

  it('has 15 languages to accept', () => {
    expect(LOCALES).toHaveLength(15)
  })

  it.each([undefined, 42, 'pt-br', 'xx', '', 'system', 'en-XA', 'ar-XB', { code: 'en' }])(
    'rejects %j without calling onLanguage',
    (value) => {
      const onLanguage = vi.fn()
      const h = createLanguageHandlers({ preferred: () => [], onLanguage })
      expect(() => h.setLanguage(value)).toThrow('Invalid language')
      expect(onLanguage).not.toHaveBeenCalled()
    }
  )

  it('works without an onLanguage callback', () => {
    expect(() => createLanguageHandlers({ preferred: () => [] }).setLanguage('en')).not.toThrow()
  })
})
