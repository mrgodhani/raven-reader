// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { ERROR_CODES } from '../errors'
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
  'reader.player.speedValue',
  // “+{count}”: a number with a plus sign, the same in every language.
  'catchUp.more'
])

const ALLOW_IDENTICAL: Readonly<Record<string, ReadonlySet<string>>> = {
  // "Proxy" is the same word in these languages.
  ca: new Set([
    'settings.nav.proxy',
    'settings.ai.model.title',
    'catchUp.articles',
    'shell.accounts.local',
    'list.readingMinutes',
    'reader.toolbar.label'
  ]),
  // “Server” is the same word in German, Italian and Dutch.
  de: new Set(['settings.nav.proxy', 'list.fallbackFeed', 'settings.ai.server.title']),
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
    'catchUp.articles',
    'list.readingMinutes',
    'reader.toolbar.label'
  ]),
  it: new Set([
    'settings.ai.server.title',
    'settings.nav.proxy',
    'settings.ai.provider.title',
    'list.readingMinutes',
    'list.fallbackFeed'
  ]),
  // "AI" is the same abbreviation in Dutch, Japanese and Chinese.
  // "Accounts" is the Dutch word too.
  // "min" is the usual compact form for minutes in Dutch and Polish too, without a period.
  nl: new Set([
    'settings.ai.server.title',
    // "Focus" is the Dutch word too, and the name macOS gives its own Focus feature.
    'reader.toolbar.focus',
    'settings.nav.ai',
    'settings.ai.title',
    'settings.ai.model.title',
    'settings.ai.model.context',
    'settings.nav.proxy',
    'settings.nav.accounts',
    'list.readingMinutes',
    'list.fallbackFeed'
  ]),
  pl: new Set([
    'settings.nav.proxy',
    'settings.ai.model.title',
    'list.readingMinutes',
    'list.fallbackFolder'
  ]),
  'pt-BR': new Set([
    'settings.nav.proxy',
    'shell.accounts.local',
    'list.readingMinutes',
    'list.fallbackFeed'
  ]),
  tr: new Set(['settings.nav.proxy', 'settings.ai.model.title']),
  ja: new Set(['settings.nav.ai', 'settings.ai.title']),
  'zh-CN': new Set(['settings.nav.ai', 'settings.ai.title']),
  'zh-TW': new Set(['settings.nav.ai', 'settings.ai.title'])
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
    'settings.rules.editor.name',
    'settings.feeds.descriptionPlain',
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
    'settings.about.version',
    'settings.about.updates',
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
    'settings.about.version',
    'cron.fields.minute'
  ],
  it: [
    'settings.feeds.descriptionPlain',
    'settings.feeds.account',
    'settings.feeds.columnFeed',
    'settings.feeds.ok',
    'settings.import.fileSummary',
    'settings.proxy.host',
    'settings.proxy.password',
    'settings.accounts.server'
  ],
  nl: [
    'settings.feeds.descriptionPlain',
    'settings.feeds.account',
    'settings.feeds.columnFeed',
    'settings.feeds.columnStatus',
    'settings.feeds.ok',
    'settings.import.fileSummary',
    'settings.refresh.interval',
    'settings.proxy.protocol',
    'settings.proxy.host',
    'settings.accounts.feeds',
    'settings.accounts.server',
    'settings.about.updates'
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

// ---- English keys against the source ----

// The app's own sources, as text. Vite leaves this file out of its own glob, and the tests are
// left out here too: a test may name a key, or a made-up one, without the app using it.
const SOURCE = import.meta.glob<string>('../../**/*.{ts,vue}', {
  query: '?raw',
  eager: true,
  import: 'default'
})
const APP_SOURCES: readonly [path: string, text: string][] = Object.entries(SOURCE).filter(
  ([path]) => !path.endsWith('.test.ts') && !path.endsWith('.d.ts')
)
const CORPUS = APP_SOURCES.map(([, text]) => text).join('\n')

const QUOTED_KEY = String.raw`(['"\`])([A-Za-z][\w-]*(?:\.[\w-]+)+)\1`

/** The first argument of every `t('group.name')` call: a message the app asks for by key. */
function translatedKeys(source: string): string[] {
  return [...source.matchAll(new RegExp(String.raw`(?<![\w$.])t\(\s*${QUOTED_KEY}`, 'g'))].map(
    (m) => m[2]
  )
}

/** The value of every `key: 'group.name'` property: a message kept as data (a `Message`). */
function keyProperties(source: string): string[] {
  return [...source.matchAll(new RegExp(String.raw`\bkey:\s*${QUOTED_KEY}`, 'g'))].map((m) => m[2])
}

/** Every quoted dotted name in a plain module, where a table of message keys would live. */
function quotedNames(source: string): string[] {
  return [...source.matchAll(new RegExp(QUOTED_KEY, 'g'))].map((m) => m[2])
}

describe('the key finders', () => {
  it('read the first argument of t(), in any quote style', () => {
    expect(translatedKeys(`t('a.b') + t("c.d.e", { n: 1 }) + t(\`f.g\`) + t( 'h.i' )`)).toEqual([
      'a.b',
      'c.d.e',
      'f.g',
      'h.i'
    ])
  })

  it('ignore other calls, variables and template keys', () => {
    expect(
      translatedKeys(`split('a.b') + format('c.d') + x.t('e.f') + t(key) + t(\`a.\${x}\`)`)
    ).toEqual([])
  })

  it('read key: properties', () => {
    expect(keyProperties(`{ key: 'a.b', params: { key: 'c.d' } }`)).toEqual(['a.b', 'c.d'])
    expect(keyProperties(`{ keys: 'a.b', monkey: 'c.d' }`)).toEqual([])
  })

  it('read quoted dotted names, and nothing else', () => {
    expect(quotedNames(`'a.b' + "c.d.e" + 'word' + 'a b.c'`)).toEqual(['a.b', 'c.d.e'])
  })
})

describe('the English catalog and the source agree', () => {
  const en = leaves(read('en'))
  const keys = [...en.keys()]
  const groups = Object.keys(read('en') as Record<string, unknown>)
  const prefixes = new Set(
    keys.flatMap((k) => k.split('.').map((_, i, parts) => parts.slice(0, i + 1).join('.')))
  )

  it('finds the sources it is meant to scan', () => {
    expect(APP_SOURCES.length).toBeGreaterThan(150)
    expect(CORPUS).toContain("'settings.nav.feeds'")
  })

  // The only keys built at run time are the error messages: `errors.${error.code}` in
  // shared/errors.ts, one per code in the closed list. Tying them to that list in both directions
  // means a code without a message, or a message without a code, fails here.
  it('has exactly one errors.* message for each error code', () => {
    expect(SOURCE['../errors.ts']).toContain('`errors.${')
    const messages = keys.filter((k) => k.startsWith('errors.')).sort()
    expect(messages).toEqual(ERROR_CODES.map((code) => `errors.${code}`).sort())
  })

  it('uses every other key somewhere in the app', () => {
    const quoted = new Set(quotedNames(CORPUS))
    const unused = keys.filter((k) => !k.startsWith('errors.') && !quoted.has(k))
    expect(unused).toEqual([])
  })

  // A typo in a key the compiler can't see would put the key itself on screen. Names that only
  // look like keys are listed with the reason.
  const NOT_KEYS: ReadonlySet<string> = new Set([
    'settings.json' // the settings file's name, in main/i18n.ts
  ])

  it('has a message for every key the app asks for', () => {
    const asked = APP_SOURCES.flatMap(([path, text]) => [
      ...translatedKeys(text),
      ...keyProperties(text),
      // plain modules also keep keys in tables; a component's quoted dotted names are mostly
      // template expressions (`v-if="errors.secret"`) and example hosts
      ...(path.endsWith('.ts')
        ? quotedNames(text).filter((n) => groups.includes(n.split('.')[0]))
        : [])
    ])
    const missing = [...new Set(asked)].filter((n) => !prefixes.has(n) && !NOT_KEYS.has(n)).sort()
    expect(missing).toEqual([])
  })
})
