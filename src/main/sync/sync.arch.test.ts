// @vitest-environment node
import { posix } from 'node:path'
import { describe, expect, it } from 'vitest'

// Architecture rules for the sync provider boundary (SPEC-service-sync, success criterion E1):
// a protocol's wire details live in its adapter folder, nothing else compares against a protocol
// or service id, and the engine reaches an adapter only through the `SyncProvider` type. Adding
// a provider must not mean editing the engine, the database layer, the stores or the components.
// Plain source scanning, so it needs no native module and runs under `npm test`.

// Vite leaves the importing file out of its own glob, so this file never scans itself.
const RAW = import.meta.glob<string>('../../**/*.{ts,vue,json}', {
  query: '?raw',
  eager: true,
  import: 'default'
})

// Vite keys each file relative to this one; every key becomes a path from the repository root,
// e.g. `src/main/sync/engine.ts`.
const SOURCES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(RAW).map(([key, source]) => [posix.join('src/main/sync', key), source])
)

const isTest = (path: string): boolean => /\.test\.ts$/.test(path)
const isFixture = (path: string): boolean => path.includes('/__fixtures__/')

// ---- Rule 1: Feedbin's wire details stay in its adapter folder ----

const FEEDBIN_DIR = 'src/main/sync/protocols/feedbin/'

// Wire details that belong only to Feedbin. `/v2/` is its endpoint prefix; the other three are
// field and endpoint names that nothing else in the product uses.
const DISTINCTIVE_WIRE = /\/v2\/|\bunread_entries\b|\bstarred_entries\b|\btaggings\b/

// `feed_id` and `created_at` are also Feedbin wire fields, but they are ordinary names elsewhere,
// so a repository-wide ban would be wrong. They are legitimately used by:
//  - `src/main/db/`: the library's own SQLite columns (`articles.feed_id`, `ai_digests.created_at`)
//    and the migrations and tests that write them.
//  - `src/main/ai/`: the Anthropic models API returns `created_at`.
//  - `src/renderer/src/lib/__fixtures__/`: code-highlighting samples (an SQL snippet).
// Everywhere else they count as Feedbin leakage.
const AMBIGUOUS_WIRE = /\bfeed_id\b|\bcreated_at\b/
const AMBIGUOUS_WIRE_EXEMPT: readonly string[] = [
  'src/main/db/',
  'src/main/ai/',
  'src/renderer/src/lib/__fixtures__/'
]

export function wireLeaks(path: string, source: string): string[] {
  if (path.startsWith(FEEDBIN_DIR)) return []
  const found: string[] = []
  const m = source.match(DISTINCTIVE_WIRE)
  if (m) found.push(m[0])
  if (!AMBIGUOUS_WIRE_EXEMPT.some((p) => path.startsWith(p))) {
    const a = source.match(AMBIGUOUS_WIRE)
    if (a) found.push(a[0])
  }
  return found
}

// ---- Rule 2: no comparison against a protocol or service id ----

const IDS = '(?:feedbin|miniflux|freshrss)'
const Q = `['"\`]`
const ID_COMPARISON = new RegExp(
  `(?:[!=]==?\\s*${Q}${IDS}${Q})|(?:${Q}${IDS}${Q}\\s*[!=]==?)|(?:\\bcase\\s+${Q}${IDS}${Q})`
)

// Where behaviour must be the same for every provider. Descriptors (`src/shared/sync/services.ts`)
// and the registry (`src/main/sync/protocols/index.ts`) are the places that may name ids, and
// they are outside these folders. Tests and the dev preview (`src/renderer/src/dev/`) are exempt.
const NO_COMPARE: readonly string[] = [
  'src/main/sync/engine.ts',
  'src/main/sync/service.ts',
  'src/main/db/',
  'src/renderer/src/stores/',
  'src/renderer/src/components/'
]

export function idComparisons(path: string, source: string): string[] {
  const covered = NO_COMPARE.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p))
  if (!covered || isTest(path) || isFixture(path) || path.startsWith('src/renderer/src/dev/')) {
    return []
  }
  return source.match(new RegExp(ID_COMPARISON.source, 'g')) ?? []
}

// ---- Rule 3: the engine imports only the provider types from `protocols/` ----

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

export function protocolImports(source: string): string[] {
  const code = stripComments(source)
  const bad: string[] = []
  // static imports and re-exports: `import type { X } from '…'`, `export … from '…'`
  for (const m of code.matchAll(
    /\b(import|export)\b(\s+type\b)?[^'"`;]*?\bfrom\s*(['"])([^'"]+)\3/g
  )) {
    const [, , typeOnly, , spec] = m
    if (/protocols/.test(spec) && !(typeOnly && spec === './protocols/types')) bad.push(m[0].trim())
  }
  // side-effect imports, dynamic imports and require
  for (const m of code.matchAll(
    /(?:\bimport\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)(['"])([^'"]+)\1/g
  )) {
    if (/protocols/.test(m[2])) bad.push(m[0].trim())
  }
  return bad
}

// ---- The rules on the real sources ----

const entries = Object.entries(SOURCES)

describe('the source tree', () => {
  it('finds the sources it is meant to scan', () => {
    expect(SOURCES['src/main/sync/engine.ts']).toBeDefined()
    expect(SOURCES['src/main/sync/protocols/index.ts']).toBeDefined()
    expect(Object.keys(SOURCES).some((p) => p.startsWith(FEEDBIN_DIR))).toBe(true)
    expect(Object.keys(SOURCES).some((p) => p.startsWith('src/renderer/src/stores/'))).toBe(true)
    expect(Object.keys(SOURCES).some((p) => p.startsWith('src/main/db/'))).toBe(true)
  })

  it('keeps Feedbin’s endpoint paths and wire field names inside its adapter folder', () => {
    const leaks = entries.flatMap(([path, source]) =>
      wireLeaks(path, source).map((w) => `${path}: ${w}`)
    )
    expect(leaks).toEqual([])
  })

  it('never compares against a protocol or service id outside the descriptors and registry', () => {
    const found = entries.flatMap(([path, source]) =>
      idComparisons(path, source).map((c) => `${path}: ${c}`)
    )
    expect(found).toEqual([])
  })

  it('lets the engine import only types from ./protocols/types', () => {
    expect(protocolImports(SOURCES['src/main/sync/engine.ts'])).toEqual([])
  })
})

describe('the rules themselves', () => {
  it('flags wire details outside the adapter and ignores the adapter and exempt folders', () => {
    expect(wireLeaks('src/main/sync/engine.ts', "get('/v2/entries.json')")).toHaveLength(1)
    expect(wireLeaks('src/shared/sync/x.ts', 'const { feed_id } = row')).toEqual(['feed_id'])
    expect(wireLeaks(`${FEEDBIN_DIR}map.ts`, 'x.feed_id /v2/ taggings')).toEqual([])
    expect(wireLeaks('src/main/db/schema.ts', "text('feed_id'), created_at")).toEqual([])
    expect(wireLeaks('src/main/db/x.ts', 'unread_entries')).toHaveLength(1)
  })

  it('flags id comparisons in every spelling and ignores other uses', () => {
    const p = 'src/main/sync/engine.ts'
    for (const s of [
      "if (x === 'feedbin')",
      "if (x !== 'miniflux')",
      'if (x == "freshrss")',
      "if ('feedbin' === x)",
      "switch (x) { case 'miniflux': break }"
    ]) {
      expect(idComparisons(p, s), s).toHaveLength(1)
    }
    expect(idComparisons(p, "const id = 'feedbin'")).toEqual([])
    expect(idComparisons('src/shared/sync/services.ts', "x === 'feedbin'")).toEqual([])
    expect(idComparisons('src/main/db/x.test.ts', "x === 'feedbin'")).toEqual([])
    expect(idComparisons('src/renderer/src/stores/a.ts', "x === 'feedbin'")).toHaveLength(1)
  })

  it('accepts only a type import of ./protocols/types', () => {
    expect(protocolImports("import type { SyncProvider } from './protocols/types'")).toEqual([])
    expect(protocolImports("import { PROTOCOLS } from './protocols/index'")).toHaveLength(1)
    expect(protocolImports("import { type SyncProvider } from './protocols/types'")).toHaveLength(1)
    expect(protocolImports("import type { A } from './protocols/feedbin/adapter'")).toHaveLength(1)
    expect(protocolImports("const m = await import('./protocols/index')")).toHaveLength(1)
    expect(
      protocolImports("export { createFeedbinProvider } from './protocols/feedbin/adapter'")
    ).toHaveLength(1)
    expect(protocolImports("// from './protocols/index'")).toEqual([])
  })
})
