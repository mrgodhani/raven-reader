// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { catalogLoaders } from './catalogs'
import { LOCALES } from './locales'
import { isPluralForms, type PluralForms } from './translate'

// Every JSON file in the folder, parsed, by path: './catalogs/de.json'.
const FILES = import.meta.glob<unknown>('./catalogs/*.json', { eager: true, import: 'default' })
const read = (code: string): unknown => FILES[`./catalogs/${code}.json`]

/**
 * Keys a language may leave exactly as in English, per language, each with the reason. Keep it
 * short: technical tokens and names that really are the same word in that language.
 */
/**
 * Messages that are a pattern of placeholders and punctuation, not words, so a language may
 * legitimately write them exactly as English does ("{status}{title}. {feed}, {time}").
 */
const STRUCTURAL: ReadonlySet<string> = new Set([
  'list.row.label',
  // A glyph, and units written the same way in every language.
  'reader.toolbar.textSizeGlyph',
  'reader.toolbar.sizeValue',
  'reader.player.speedValue'
])

const ALLOW_IDENTICAL: Readonly<Record<string, ReadonlySet<string>>> = {
  // "Proxy" is the same word in these languages.
  ca: new Set([
    'settings.nav.proxy',
    'shell.accounts.local',
    'list.readingMinutes',
    'reader.toolbar.label'
  ]),
  de: new Set(['settings.nav.proxy', 'list.fallbackFeed']),
  es: new Set([
    'settings.nav.proxy',
    'shell.accounts.local',
    'list.readingMinutes',
    'list.fallbackFeed'
  ]),
  // "Source" is the French word too.
  fr: new Set([
    'settings.nav.proxy',
    'shell.accounts.local',
    'shell.sidebar.sourcesLabel',
    'list.readingMinutes',
    'reader.toolbar.label'
  ]),
  it: new Set(['settings.nav.proxy', 'list.readingMinutes', 'list.fallbackFeed']),
  // "Accounts" is the Dutch word too.
  // "min" is the usual compact form for minutes in Dutch and Polish too, without a period.
  nl: new Set([
    'settings.nav.proxy',
    'settings.nav.accounts',
    'list.readingMinutes',
    'list.fallbackFeed'
  ]),
  pl: new Set(['settings.nav.proxy', 'list.readingMinutes', 'list.fallbackFolder']),
  'pt-BR': new Set([
    'settings.nav.proxy',
    'shell.accounts.local',
    'list.readingMinutes',
    'list.fallbackFeed'
  ]),
  tr: new Set(['settings.nav.proxy'])
}

/**
 * Dialog messages that really are the same in a language: "Podcast" as a label, "Name" in
 * German, "Folder" in Polish, and the English plural forms "{count} feed(s)" and "{count} item(s)"
 * in languages that borrow the word.
 */
const DIALOGS_IDENTICAL: Readonly<Record<string, readonly string[]>> = {
  de: ['dialogs.name', 'dialogs.addFeed.kind.podcast'],
  es: ['dialogs.addFeed.feedCount'],
  fr: ['dialogs.addFeed.kind.podcast'],
  it: ['dialogs.addFeed.kind.podcast', 'dialogs.addFeed.feedCount'],
  nl: ['dialogs.addFeed.kind.podcast', 'dialogs.addFeed.items', 'dialogs.addFeed.feedCount'],
  pl: ['dialogs.folder.label', 'dialogs.addFeed.kind.podcast'],
  'pt-BR': ['dialogs.addFeed.kind.podcast', 'dialogs.addFeed.items', 'dialogs.addFeed.feedCount'],
  tr: ['dialogs.addFeed.kind.podcast'],
  'zh-TW': ['dialogs.addFeed.kind.podcast']
}

/**
 * Settings messages that really are the same in a language: "Feed", "Status", "Account" and
 * "OK" as labels, and a pattern of placeholders and a preposition ("{feeds} in {folders}").
 */
const SETTINGS_IDENTICAL: Readonly<Record<string, readonly string[]>> = {
  ca: [
    'settings.import.articleCount',
    'settings.refresh.interval',
    'settings.proxy.protocol',
    'settings.proxy.port'
  ],
  de: [
    'settings.feeds.columnFeed',
    'settings.feeds.columnStatus',
    'settings.feeds.ok',
    'settings.import.fileSummary',
    'settings.proxy.host',
    'settings.proxy.port',
    'settings.appearance.themeSystem',
    'settings.accounts.nameOptional',
    'settings.accounts.feeds',
    'settings.accounts.server',
    'cron.fields.minute'
  ],
  es: [
    'settings.feeds.columnFeed',
    'settings.feeds.ok',
    'settings.proxy.host',
    'settings.accounts.feeds'
  ],
  fr: [
    'settings.feeds.ok',
    'settings.import.articleCount',
    'settings.proxy.port',
    'settings.accounts.service',
    'cron.fields.minute'
  ],
  it: [
    'settings.feeds.account',
    'settings.feeds.columnFeed',
    'settings.feeds.ok',
    'settings.import.fileSummary',
    'settings.proxy.host',
    'settings.proxy.password',
    'settings.accounts.server'
  ],
  nl: [
    'settings.feeds.account',
    'settings.feeds.columnFeed',
    'settings.feeds.columnStatus',
    'settings.feeds.ok',
    'settings.import.fileSummary',
    'settings.refresh.interval',
    'settings.proxy.protocol',
    'settings.proxy.host',
    'settings.accounts.feeds',
    'settings.accounts.server'
  ],
  pl: ['settings.feeds.ok', 'settings.proxy.host', 'settings.proxy.port'],
  'pt-BR': [
    'settings.feeds.columnFeed',
    'settings.feeds.columnStatus',
    'settings.feeds.ok',
    'settings.proxy.host',
    'settings.accounts.feeds'
  ]
}

/** Menu and dialog labels that are the same in a language: "Zoom", French "Services", Polish "Import OPML". */
const MENU_IDENTICAL: Readonly<Record<string, readonly string[]>> = {
  ca: ['menu.zoom'],
  es: ['menu.zoom'],
  fr: ['menu.services', 'menu.zoom'],
  it: ['menu.file', 'menu.zoom'],
  'pt-BR': ['menu.zoom'],
  // "Import OPML" is the same in Polish.
  pl: ['files.importTitle']
}

/** How many whole numbers from 0 to 1000 a language puts in a plural category. */
function integersIn(code: string, category: string): number {
  const rules = new Intl.PluralRules(code)
  let count = 0
  for (let n = 0; n <= 1000; n++) if (rules.select(n) === category) count++
  return count
}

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
        // A plural form that matches exactly one number may say it in words instead of {count}
        // (Arabic "two articles" is one word), but must keep every other placeholder.
        const wordsForOne = typeof leaf !== 'string' && integersIn(code, category) === 1
        const wanted = wordsForOne ? expected.filter((name) => name !== 'count') : expected
        const found = wordsForOne
          ? placeholders(text).filter((name) => name !== 'count')
          : placeholders(text)
        expect(found, `${key} ${category}`).toEqual(wanted)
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

  it.skipIf(code !== 'en')('puts {count} in every English plural form', () => {
    for (const [key, leaf] of entries) {
      if (typeof leaf === 'string') continue
      for (const [category, text] of strings(leaf)) {
        expect(placeholders(text), `${key} ${category}`).toContain('count')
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
      if (
        STRUCTURAL.has(key) ||
        ALLOW_IDENTICAL[code]?.has(key) ||
        DIALOGS_IDENTICAL[code]?.includes(key) ||
        SETTINGS_IDENTICAL[code]?.includes(key) ||
        MENU_IDENTICAL[code]?.includes(key)
      )
        continue
      for (const [category, text] of strings(leaf)) {
        const source = englishFor(key, category)
        expect(text, `${key} ${category}`).not.toBe(source)
      }
    }
  })
})
