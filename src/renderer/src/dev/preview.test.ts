import { describe, expect, it } from 'vitest'
import { LOCALES } from '@shared/i18n/locales'
import { parseLangParam } from './preview'

describe('parseLangParam', () => {
  it.each(LOCALES.map((l) => l.code))('accepts the language %s', (code) => {
    expect(parseLangParam(`?lang=${code}`)).toBe(code)
  })

  it.each(['en-XA', 'ar-XB'])('accepts the pseudo-locale %s', (code) => {
    expect(parseLangParam(`?theme=dark&lang=${code}`)).toBe(code)
  })

  it.each(['?lang=xx', '?lang=', '?lang=system', '?lang=pt-br', '?theme=dark', ''])(
    'ignores %j',
    (search) => {
      expect(parseLangParam(search)).toBeNull()
    }
  )
})
