import { describe, expect, it } from 'vitest'
import { languageLine, type AiOutputLanguage } from './language'
import { LOCALES } from '../i18n/locales'

const ARTICLE = 'Write in the article’s language.'

describe('languageLine', () => {
  it('returns the article line for article', () => {
    expect(languageLine('article', ARTICLE)).toBe(ARTICLE)
  })

  it('names a known locale', () => {
    const de = LOCALES.find((l) => l.code === 'de')!
    expect(languageLine('de', ARTICLE)).toBe(`Write in ${de.endonym} (language tag ${de.nameTag}).`)
  })

  it('falls back to the article line for an unknown code', () => {
    expect(languageLine('xx' as AiOutputLanguage, ARTICLE)).toBe(ARTICLE)
  })
})
