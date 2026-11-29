import { describe, expect, it } from 'vitest'
import { matchesQuery, normalizeText } from './search'

const article = {
  title: 'The quiet return of the personal website',
  summary: 'People started writing at home again.'
}

describe('normalizeText', () => {
  it('lowercases and strips accents', () => {
    expect(normalizeText('Café ÉLAN')).toBe('cafe elan')
  })
})

describe('matchesQuery', () => {
  it('matches every article for an empty query', () => {
    expect(matchesQuery(article, 'Margins & Measures', '   ')).toBe(true)
  })

  it('matches words in the title, summary or feed name, case-insensitively', () => {
    expect(matchesQuery(article, 'Margins & Measures', 'QUIET')).toBe(true)
    expect(matchesQuery(article, 'Margins & Measures', 'home')).toBe(true)
    expect(matchesQuery(article, 'Margins & Measures', 'margins')).toBe(true)
  })

  it('requires every word of the query to match somewhere', () => {
    expect(matchesQuery(article, 'Margins & Measures', 'personal home')).toBe(true)
    expect(matchesQuery(article, 'Margins & Measures', 'personal podcast')).toBe(false)
  })

  it('ignores accents on either side', () => {
    expect(matchesQuery({ title: 'Café notes', summary: '' }, 'Feed', 'cafe')).toBe(true)
    expect(matchesQuery(article, 'Margins', 'pérsonal')).toBe(true)
  })
})
