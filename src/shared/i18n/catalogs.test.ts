// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { catalogLoaders } from './catalogs'
import { LOCALES } from './locales'
import { isPluralForms, type PluralForms } from './translate'

// Every JSON file in the folder, parsed, by path: './catalogs/de.json'.
const FILES = import.meta.glob<unknown>('./catalogs/*.json', { eager: true, import: 'default' })
const read = (code: string): unknown => FILES[`./catalogs/${code}.json`]

/**
 * Keys or English values a translation may leave exactly as in English, each with the reason.
 * Keep it short: technical tokens and names (OPML, RSS, Podcast, …) only.
 */
const ALLOW_IDENTICAL: ReadonlySet<string> = new Set<string>([])

type Leaf = string | PluralForms

/** Every message in a catalog by dotted key. Anything that isn't a message is a group. */
function leaves(
  tree: unknown,
  prefix = '',
  out = new Map<string, unknown>()
): Map<string, unknown> {
  if (typeof tree !== 'object' || tree === null || Array.isArray(tree)) return out
  for (const [name, value] of Object.entries(tree)) {
    const key = prefix + name
    if (typeof value === 'string' || isPluralForms(value)) out.set(key, value)
    else if (typeof value === 'object' && value !== null && !Array.isArray(value))
      leaves(value, `${key}.`, out)
    else out.set(key, value)
  }
  return out
}

/** Each value with a label: the message itself, or one entry per plural category. */
function strings(leaf: Leaf): [string, string][] {
  return typeof leaf === 'string' ? [['', leaf]] : Object.entries(leaf)
}

function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
}

/** The tags in a message (`{#name}` opens, `{/name}` closes), as `#name` and `/name`, sorted. */
function tagNames(text: string): string[] {
  return [...new Set([...text.matchAll(/\{([#/])(\w+)\}/g)].map((m) => m[1] + m[2]))].sort()
}

describe('tagNames', () => {
  it('lists each tag, opening and closing, sorted and de-duplicated', () => {
    expect(tagNames('a {#b}x{/b} {#a}y{/a} {#b}z{/b}')).toEqual(['#a', '#b', '/a', '/b'])
  })

  it('ignores placeholders and plain text, and spots an unbalanced tag', () => {
    expect(tagNames('{count} items')).toEqual([])
    expect(tagNames('{#b}x')).toEqual(['#b'])
    expect(tagNames('{#b}x')).not.toEqual(tagNames('{#b}x{/b}'))
  })
})

const english = leaves(read('en')) as Map<string, Leaf>

function englishFor(key: string, category: string): string {
  const leaf = english.get(key) as Leaf
  if (typeof leaf === 'string') return leaf
  return leaf[category as keyof PluralForms] ?? leaf.other
}

describe('catalog files', () => {
  it('has one file per language, named for its code, and nothing else', () => {
    const files = Object.keys(FILES).sort()
    expect(files).toEqual(LOCALES.map((l) => `./catalogs/${l.code}.json`).sort())
  })

  it('has a loader for each language and no others', () => {
    expect(Object.keys(catalogLoaders).sort()).toEqual(LOCALES.map((l) => l.code).sort())
  })

  it('gives English at least one message and one plural', () => {
    const values = [...english.values()]
    expect(values.some((v) => typeof v === 'string')).toBe(true)
    expect(values.some((v) => isPluralForms(v))).toBe(true)
  })
})

describe.each(LOCALES.map((l) => l.code))('%s catalog', (code) => {
  const own = leaves(read(code))
  const entries = [...own.entries()].filter(
    (e): e is [string, Leaf] => typeof e[1] === 'string' || isPluralForms(e[1])
  )

  it('exists and its loader returns it', async () => {
    expect(read(code)).toBeTypeOf('object')
    expect(await catalogLoaders[code]()).toEqual(read(code))
  })

  it('has exactly the English keys', () => {
    expect([...own.keys()].sort()).toEqual([...english.keys()].sort())
  })

  it('has a string wherever English has one', () => {
    for (const [key, value] of english) {
      if (typeof value === 'string') expect(typeof own.get(key), key).toBe('string')
    }
  })

  it('gives every plural exactly the categories the language uses', () => {
    const categories = [...new Intl.PluralRules(code).resolvedOptions().pluralCategories].sort()
    for (const [key, value] of english) {
      if (typeof value === 'string') continue
      const forms = own.get(key)
      expect(isPluralForms(forms), `${key} is a plural`).toBe(true)
      expect(Object.keys(forms as PluralForms).sort(), key).toEqual(categories)
    }
  })

  it('has no empty messages', () => {
    for (const [key, leaf] of entries) {
      for (const [category, text] of strings(leaf)) {
        expect(text.trim(), `${key} ${category}`).not.toBe('')
      }
    }
  })

  it.skipIf(code === 'en')('keeps exactly the English placeholders', () => {
    for (const [key, leaf] of entries) {
      const expected = placeholders(englishFor(key, 'other'))
      for (const [category, text] of strings(leaf)) {
        expect(placeholders(text), `${key} ${category}`).toEqual(expected)
      }
    }
  })

  it.skipIf(code === 'en')('keeps exactly the English tags', () => {
    for (const [key, leaf] of entries) {
      const expected = tagNames(englishFor(key, 'other'))
      for (const [category, text] of strings(leaf)) {
        expect(tagNames(text), `${key} ${category}`).toEqual(expected)
      }
    }
  })

  it('uses typographic quotes and apostrophes', () => {
    for (const [key, leaf] of entries) {
      for (const [category, text] of strings(leaf)) {
        expect(text, `${key} ${category}`).not.toMatch(/['"]/)
      }
    }
  })

  it('has no HTML', () => {
    for (const [key, leaf] of entries) {
      for (const [category, text] of strings(leaf)) {
        expect(text, `${key} ${category}`).not.toMatch(/<\/?[a-z!][^>]*>/i)
      }
    }
  })

  it.skipIf(code === 'en')('is drafted, not copied from English', () => {
    for (const [key, leaf] of entries) {
      if (ALLOW_IDENTICAL.has(key)) continue
      for (const [category, text] of strings(leaf)) {
        const source = englishFor(key, category)
        if (ALLOW_IDENTICAL.has(source)) continue
        expect(text, `${key} ${category}`).not.toBe(source)
      }
    }
  })
})
