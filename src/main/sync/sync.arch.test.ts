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

// ---- Rule 1: each protocol's wire details stay in its adapter folder ----

const PROTOCOLS_DIR = 'src/main/sync/protocols/'
const FEEDBIN_DIR = `${PROTOCOLS_DIR}feedbin/`
const MINIFLUX_DIR = `${PROTOCOLS_DIR}miniflux/`
const GREADER_DIR = `${PROTOCOLS_DIR}greader/`
// The ClientLogin strategy speaks the Google Reader API's sign-in, so its terms live there too.
const CLIENT_LOGIN = 'src/main/sync/auth/clientLogin'
const AUTH_TEST = 'src/main/sync/auth/auth.test.ts'

// Wire details that belong to one protocol only: endpoint paths and field names nothing else in
// the product uses, and the paths (prefixes) where they may appear. (A bare `/v1/` is not one:
// the AI providers' APIs use it too.)
const DISTINCTIVE_WIRE: ReadonlyArray<{ homes: readonly string[]; pattern: RegExp }> = [
  {
    homes: [FEEDBIN_DIR],
    pattern: /\/v2\/|\bunread_entries\b|\bstarred_entries\b|\btaggings\b|\bold_name\b|\bnew_name\b/
  },
  {
    homes: [MINIFLUX_DIR],
    pattern:
      /\/v1\/(?:entries|feeds|categories|me)\b|\bchanged_after\b|\bentry_ids\b|\bafter_entry_id\b|\bcategory_id\b/
  },
  {
    homes: [GREADER_DIR, CLIENT_LOGIN, AUTH_TEST],
    pattern:
      /\/reader\/api\/0\/|\bClientLogin\b|\bGoogleLogin\b|\bcom\.google\b|\bitemRefs\b|\bquickadd\b|\brename-tag\b|\bdisable-tag\b/
  }
]

// `feed_id` and `created_at` are wire fields of more than one protocol, and ordinary names
// elsewhere, so a repository-wide ban would be wrong. They are legitimately used by:
//  - the adapter folders (`src/main/sync/protocols/<id>/`), whose wire it is.
//  - `src/main/db/`: the library's own SQLite columns (`articles.feed_id`, `ai_digests.created_at`)
//    and the migrations and tests that write them.
//  - `src/main/ai/`: the Anthropic models API returns `created_at`.
//  - `src/renderer/src/lib/__fixtures__/`: code-highlighting samples (an SQL snippet).
// Everywhere else they count as leakage.
const AMBIGUOUS_WIRE = /\bfeed_id\b|\bcreated_at\b/
const AMBIGUOUS_WIRE_EXEMPT: readonly string[] = [
  PROTOCOLS_DIR,
  'src/main/db/',
  'src/main/ai/',
  'src/renderer/src/lib/__fixtures__/'
]

export function wireLeaks(path: string, source: string): string[] {
  const found: string[] = []
  for (const { homes, pattern } of DISTINCTIVE_WIRE) {
    if (homes.some((home) => path.startsWith(home))) continue
    const m = source.match(pattern)
    if (m) found.push(m[0])
  }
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
  'src/main/sync/sendEdits.ts',
  'src/main/sync/manage.ts',
  'src/main/sync/editInput.ts',
  'src/main/sync/ipc.ts',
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
    expect(Object.keys(SOURCES).some((p) => p.startsWith(MINIFLUX_DIR))).toBe(true)
    expect(Object.keys(SOURCES).some((p) => p.startsWith(GREADER_DIR))).toBe(true)
    expect(Object.keys(SOURCES).some((p) => p.startsWith('src/renderer/src/stores/'))).toBe(true)
    expect(Object.keys(SOURCES).some((p) => p.startsWith('src/main/db/'))).toBe(true)
  })

  it('keeps each protocol’s endpoint paths and wire field names inside its adapter folder', () => {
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

// ---- Rule 4: the accounts cleaning rules are main-process only (the renderer never rewrites an account) ----
// `src/shared/settingsMirror.ts` is imported by the renderer, so a file under `src/shared/` that
// imported `accountRefs` would pull it into the renderer transitively. Only `src/main/` may.

const ACCOUNT_REFS_IMPORT = /(?:from|import)\s*\(?\s*['"][^'"]*\/accountRefs(?:\.(?:ts|js))?['"]/
const ACCOUNT_REFS_TEST = 'src/shared/sync/accountRefs.test.ts'

export function accountRefsImporters(sources: Readonly<Record<string, string>>): string[] {
  return Object.entries(sources)
    .filter(([, source]) => ACCOUNT_REFS_IMPORT.test(source))
    .map(([path]) => path)
}

export function accountRefsViolations(sources: Readonly<Record<string, string>>): {
  outsideMain: string[]
  inShared: string[]
  inRenderer: string[]
} {
  const importers = accountRefsImporters(sources)
  return {
    outsideMain: importers.filter((p) => !p.startsWith('src/main/') && p !== ACCOUNT_REFS_TEST),
    inShared: importers.filter((p) => p.startsWith('src/shared/') && p !== ACCOUNT_REFS_TEST),
    inRenderer: importers.filter((p) => p.startsWith('src/renderer/'))
  }
}

describe('the accounts cleaning rules', () => {
  it('are imported only by src/main/ and their own test', () => {
    expect(accountRefsViolations(SOURCES).outsideMain).toEqual([])
  })

  it('are imported by nothing else under src/shared/, by value or by type', () => {
    expect(accountRefsViolations(SOURCES).inShared).toEqual([])
  })

  it('are imported by nothing under src/renderer/', () => {
    expect(accountRefsViolations(SOURCES).inRenderer).toEqual([])
  })

  it('are in fact imported from src/main/ (the scan finds something)', () => {
    expect(accountRefsImporters(SOURCES).some((p) => p.startsWith('src/main/'))).toBe(true)
  })

  it('matches the import in every form', () => {
    for (const s of [
      "import { x } from '@shared/sync/accountRefs'",
      "import { x } from '../../../shared/sync/accountRefs'",
      "import { x } from './accountRefs'",
      "import type { X } from './accountRefs'",
      "const m = await import('@shared/sync/accountRefs')",
      "export { x } from '@shared/sync/accountRefs'",
      "import { x } from '@shared/sync/accountRefs.ts'",
      "import { x } from './accountRefs.js'",
      "import('./accountRefs.ts')"
    ]) {
      expect(ACCOUNT_REFS_IMPORT.test(s), s).toBe(true)
    }
    for (const s of [
      "import { x } from '@shared/sync/types'",
      "import { x } from './accountRefsExtra'",
      "import { x } from './myaccountRefs'"
    ]) {
      expect(ACCOUNT_REFS_IMPORT.test(s), s).toBe(false)
    }
  })

  it('flags a violation in main-only, shared and renderer files', () => {
    const imp = "import { x } from '@shared/sync/accountRefs'"
    const v = accountRefsViolations({
      'src/main/sync/ipc.ts': imp,
      [ACCOUNT_REFS_TEST]: "import { x } from './accountRefs'",
      'src/shared/settingsMirror.ts': imp,
      'src/renderer/src/stores/x.ts': imp
    })
    expect(v.outsideMain).toEqual(['src/shared/settingsMirror.ts', 'src/renderer/src/stores/x.ts'])
    expect(v.inShared).toEqual(['src/shared/settingsMirror.ts'])
    expect(v.inRenderer).toEqual(['src/renderer/src/stores/x.ts'])
  })
})

describe('the rules themselves', () => {
  it('flags wire details outside the adapter and ignores the adapter and exempt folders', () => {
    expect(wireLeaks('src/main/sync/engine.ts', "get('/v2/entries.json')")).toHaveLength(1)
    expect(wireLeaks('src/shared/sync/x.ts', 'const { feed_id } = row')).toEqual(['feed_id'])
    expect(wireLeaks(`${FEEDBIN_DIR}map.ts`, 'x.feed_id /v2/ taggings')).toEqual([])
    expect(wireLeaks('src/main/db/schema.ts', "text('feed_id'), created_at")).toEqual([])
    expect(wireLeaks('src/main/db/x.ts', 'unread_entries')).toHaveLength(1)
    expect(wireLeaks('src/main/sync/engine.ts', "{ changed_after: '1' }")).toHaveLength(1)
    expect(wireLeaks(`${MINIFLUX_DIR}adapter.ts`, "'/v1/entries' changed_after")).toEqual([])
    expect(wireLeaks(`${MINIFLUX_DIR}adapter.ts`, "'/v2/entries.json'")).toHaveLength(1)
    expect(wireLeaks(`${FEEDBIN_DIR}adapter.ts`, 'entry_ids')).toHaveLength(1)
    expect(wireLeaks('src/main/ai/adapters/openai.ts', "'/v1/models'")).toEqual([])
    expect(wireLeaks('src/main/sync/engine.ts', "'/reader/api/0/edit-tag'")).toHaveLength(1)
    expect(wireLeaks('src/main/sync/transport.ts', "'/accounts/ClientLogin'")).toHaveLength(1)
    expect(wireLeaks('src/shared/sync/x.ts', "'user/-/state/com.google/read'")).toHaveLength(1)
    expect(wireLeaks(`${MINIFLUX_DIR}map.ts`, 'body.itemRefs')).toHaveLength(1)
    expect(wireLeaks(`${GREADER_DIR}adapter.ts`, "'/reader/api/0/' itemRefs com.google")).toEqual(
      []
    )
    expect(wireLeaks('src/main/sync/auth/clientLogin.ts', "'/accounts/ClientLogin'")).toEqual([])
    expect(wireLeaks('src/main/sync/auth/basic.ts', 'GoogleLogin')).toHaveLength(1)
    // Those of the changes to feeds and folders.
    const sending = 'src/main/sync/sendEdits.ts'
    for (const wire of [
      '{ old_name, name }',
      '{ new_name: name }',
      "'/v1/categories'",
      '{ category_id: 1 }',
      "'subscription/quickadd'",
      "'rename-tag'",
      "'disable-tag'"
    ]) {
      expect(wireLeaks(sending, wire), wire).toHaveLength(1)
    }
    expect(wireLeaks(`${MINIFLUX_DIR}adapter.ts`, "'/v1/categories' category_id")).toEqual([])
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
