// @vitest-environment node
import { describe, expect, it } from 'vitest'
import en from './catalogs/en.json'
import { PSEUDO_LOCALES, isPseudoCode, pseudoCatalog } from './pseudo'
import { isPluralForms, type Catalog } from './translate'

type Leaf = string
function leaves(tree: unknown, prefix = '', out = new Map<string, Leaf>()): Map<string, Leaf> {
  if (typeof tree === 'string') {
    out.set(prefix, tree)
    return out
  }
  if (typeof tree !== 'object' || tree === null) return out
  for (const [name, value] of Object.entries(tree)) {
    leaves(value, prefix === '' ? name : `${prefix}.${name}`, out)
  }
  return out
}

const placeholders = (s: string): string[] => s.match(/\{\w+\}/g) ?? []
const source = leaves(en)

describe('the pseudo table', () => {
  it('lists the two codes with their directions', () => {
    expect(PSEUDO_LOCALES.map((p) => [p.code, p.dir])).toEqual([
      ['en-XA', 'ltr'],
      ['ar-XB', 'rtl']
    ])
  })

  it('recognises only the pseudo codes', () => {
    expect(isPseudoCode('en-XA')).toBe(true)
    expect(isPseudoCode('ar-XB')).toBe(true)
    expect(isPseudoCode('en')).toBe(false)
    expect(isPseudoCode('system')).toBe(false)
    expect(isPseudoCode(42)).toBe(false)
  })
})

describe('en-XA', () => {
  const catalog = pseudoCatalog(en, 'en-XA')
  const made = leaves(catalog)

  it('has every key of English', () => {
    expect([...made.keys()].sort()).toEqual([...source.keys()].sort())
  })

  it('keeps the plural categories', () => {
    const walk = (a: unknown, b: unknown): void => {
      if (isPluralForms(a)) {
        expect(isPluralForms(b)).toBe(true)
        expect(Object.keys(b as object).sort()).toEqual(Object.keys(a).sort())
      } else if (typeof a === 'object' && a !== null) {
        for (const k of Object.keys(a)) walk((a as never)[k], (b as never)[k])
      }
    }
    walk(en, catalog)
  })

  it('leaves every placeholder byte-identical', () => {
    for (const [key, value] of made) {
      expect(placeholders(value), key).toEqual(placeholders(source.get(key) as string))
    }
  })

  it('never accents inside braces', () => {
    const out = pseudoCatalog({ a: { b: 'Hi {name}, {count} left' } } as never, 'en-XA')
    expect(leaves(out).get('a.b')).toContain('{name}')
    expect(leaves(out).get('a.b')).toContain('{count}')
  })

  it('brackets every value and is at least 35% longer', () => {
    for (const [key, value] of made) {
      const english = source.get(key) as string
      expect(value.startsWith('['), key).toBe(true)
      expect(value.endsWith(']'), key).toBe(true)
      expect(value.length, key).toBeGreaterThanOrEqual(english.length * 1.35)
    }
  })

  it('pads short values too', () => {
    const out = leaves(pseudoCatalog({ x: 'Abcdef' } as never, 'en-XA')).get('x') as string
    expect(out.length).toBeGreaterThanOrEqual(8.1)
    expect(out).toMatch(/^\[.*\]$/)
  })

  it('accents the letters', () => {
    const out = leaves(pseudoCatalog({ x: 'Mark all as read' } as never, 'en-XA')).get(
      'x'
    ) as string
    expect(out).not.toMatch(/[A-Za-z]{3}/)
    expect(out).toContain('·')
  })

  it('is deterministic and does not touch its input', () => {
    const before = JSON.stringify(en)
    expect(JSON.stringify(pseudoCatalog(en, 'en-XA'))).toBe(JSON.stringify(catalog))
    expect(JSON.stringify(en)).toBe(before)
  })
})

describe('ar-XB', () => {
  it('is English unchanged', () => {
    const catalog: Catalog = pseudoCatalog(en, 'ar-XB')
    expect(catalog).toEqual(en)
  })
})

describe('tag pairs in a pseudo-language', () => {
  it('keep their {#name} and {/name} markers so <Trans> still finds them', () => {
    for (const code of ['en-XA', 'ar-XB'] as const) {
      const value = leaves(pseudoCatalog(en, code)).get('reader.toolbar.bionic') ?? ''
      expect(value, code).toContain('{#b}')
      expect(value, code).toContain('{/b}')
    }
  })
})
