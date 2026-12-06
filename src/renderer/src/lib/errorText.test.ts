import { describe, expect, it, vi } from 'vitest'
import { ERROR_CODES, encodeError, type CodedError } from '@shared/errors'
import { catalogLoaders } from '@shared/i18n/catalogs'
import en from '@shared/i18n/catalogs/en.json'
import { LOCALES } from '@shared/i18n/locales'
import { createTranslator, type Catalog } from '@shared/i18n/translate'
import { describeStoredError } from './errorText'

const fallback: Catalog = en
const english = createTranslator({ locale: 'en', catalog: fallback, fallback })
/** What the reader sees: the bidi isolates around filled-in values are invisible. */
const visible = (text: string): string => text.replace(/[\u2068\u2069]/g, '')

const every: CodedError[] = ERROR_CODES.map((code) =>
  code === 'http' ? { code, status: 503 } : { code }
)

describe('describeStoredError', () => {
  it('translates a stored code', () => {
    expect(describeStoredError('timeout', english)).toBe('The site took too long to respond.')
    expect(describeStoredError('network', english)).toBe('Couldn’t reach the site.')
  })

  it('fills in the status of a stored HTTP error, untranslated', () => {
    expect(visible(describeStoredError('http:404', english))).toBe(
      'The site answered with HTTP 404.'
    )
  })

  it('shows a sentence stored before errors were codes exactly as it was stored', () => {
    for (const legacy of [
      'Couldn’t reach packetandpixel.example: the server timed out after 30 seconds.',
      'The site answered with HTTP 500.',
      'getaddrinfo ENOTFOUND',
      'HTTP:404',
      'timeout '
    ]) {
      expect(describeStoredError(legacy, english)).toBe(legacy)
    }
  })

  it('says nothing when there is no stored error', () => {
    expect(describeStoredError(undefined, english)).toBe('')
    expect(describeStoredError('', english)).toBe('')
  })

  it('has English for every code, never the code or the key itself', () => {
    for (const error of every) {
      const stored = encodeError(error)
      const text = describeStoredError(stored, english)
      expect(text, stored).not.toBe(stored)
      expect(text, stored).not.toMatch(/^errors\./)
      expect(text.trim(), stored).not.toBe('')
    }
  })

  it.each(LOCALES.map((l) => l.code))('has a %s message for every code', async (code) => {
    const onMissing = vi.fn()
    const t = createTranslator({
      locale: code,
      catalog: await catalogLoaders[code](),
      fallback,
      onMissing
    })
    for (const error of every) {
      const text = describeStoredError(encodeError(error), t)
      expect(text.trim(), `${code} ${error.code}`).not.toBe('')
      expect(text, `${code} ${error.code}`).not.toMatch(/^errors\./)
      if (error.code === 'http') expect(visible(text)).toContain('503')
    }
    expect(onMissing).not.toHaveBeenCalled()
  })
})
