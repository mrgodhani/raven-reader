import { describe, expect, it } from 'vitest'
import { LOCALES } from '@shared/i18n/locales'
import { parseFullParam, parseLangParam } from './preview'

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

describe('parseFullParam', () => {
  it('returns null when no full-article state is asked for', () => {
    expect(parseFullParam('?select=a')).toBeNull()
    expect(parseFullParam('?full=other')).toBeNull()
  })

  it('opens loading for full=loading', () => {
    expect(parseFullParam('?full=loading')).toBe('loading')
  })

  it('opens shown with a fixture that has prose and a TypeScript code block', () => {
    const state = parseFullParam('?full=shown')
    expect(state).toEqual({ html: expect.stringContaining('<pre><code class="language-ts">') })
    expect((state as { html: string }).html).toContain('<p>')
  })

  it('opens an error with the code named by fullerror', () => {
    expect(parseFullParam('?full=error&fullerror=not-a-page')).toEqual({ code: 'not-a-page' })
  })

  it('defaults the error to no-article', () => {
    expect(parseFullParam('?full=error')).toEqual({ code: 'no-article' })
  })

  it.each(['bogus', 'http', ''])('falls back to no-article for fullerror=%j', (code) => {
    expect(parseFullParam(`?full=error&fullerror=${code}`)).toEqual({ code: 'no-article' })
  })
})
