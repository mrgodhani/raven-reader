// @vitest-environment node
// The sandboxed preload can `require` only `electron` at run time (spec/SPEC-bridge-capabilities,
// row 2), so everything else it uses must be bundled into it. electron-vite externalises package
// dependencies, so a value import of any package but `electron` would become a `require` that
// fails in the sandbox. These rules keep the preload's run-time imports to `electron` and the
// bridge form, and the bridge form's to its own files. A type-only import is erased at build.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..', '..')
const PRELOAD = join(SRC, 'preload', 'index.ts')
const BRIDGE_DIR = join(SRC, 'shared', 'bridge')

interface Import {
  from: string
  typeOnly: boolean
}

/**
 * Every module specifier a file loads: static imports and re-exports (`import type` and
 * `export type` marked), side-effect imports, `require(…)` and dynamic `import(…)`.
 * An inline `import { type X }` counts as a value import: only a whole-statement `type` is
 * certain to be erased.
 */
function importsOf(source: string): Import[] {
  // Comments first, so prose such as "comes from 'x'" is never read as an import.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const found: Import[] = []
  for (const m of code.matchAll(
    /^(?:import|export)(\s+type)?\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]/gm
  )) {
    found.push({ from: m[2], typeOnly: m[1] !== undefined })
  }
  for (const m of code.matchAll(/^import\s*['"]([^'"]+)['"]/gm)) {
    found.push({ from: m[1], typeOnly: false })
  }
  for (const m of code.matchAll(/\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]/g)) {
    found.push({ from: m[1], typeOnly: false })
  }
  return found
}

const valueImports = (file: string): string[] =>
  importsOf(readFileSync(file, 'utf8'))
    .filter((i) => !i.typeOnly)
    .map((i) => i.from)

const bridgeSources = (): string[] =>
  readdirSync(BRIDGE_DIR)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => join(BRIDGE_DIR, name))

describe('the preload bundle boundary', () => {
  it('loads only electron and the bridge form at run time', () => {
    const outside = valueImports(PRELOAD).filter(
      (from) => from !== 'electron' && !/^\.\.\/shared\/bridge\/[\w-]+$/.test(from)
    )
    expect(outside).toEqual([])
  })

  it('uses the bridge form, so the check above is not passing on an empty file', () => {
    expect(valueImports(PRELOAD)).toContain('../shared/bridge/expose')
  })

  it('keeps the bridge form to its own files at run time', () => {
    const outside = bridgeSources().flatMap((file) =>
      valueImports(file)
        .filter((from) => !/^\.\/[\w-]+$/.test(from))
        .map((from) => `${relative(SRC, file).split(sep).join('/')} -> ${from}`)
    )
    expect(outside).toEqual([])
  })

  it('reads every kind of import, telling type-only ones apart', () => {
    const source = [
      "import { contextBridge } from 'electron'",
      "import type { RavenApi } from '../shared/types'",
      'import {',
      '  a,',
      '  type B',
      "} from './multi'",
      "export type { X } from './types-only'",
      "export { y } from './reexport'",
      "import './side-effect'",
      "const lazy = () => import('./lazy')",
      "const req = require('node:fs')",
      "// a comment that says from 'nowhere'",
      "/* import x from 'hidden' */",
      "export const note = 'taken from somewhere'"
    ].join('\n')
    expect(importsOf(source)).toEqual([
      { from: 'electron', typeOnly: false },
      { from: '../shared/types', typeOnly: true },
      { from: './multi', typeOnly: false },
      { from: './types-only', typeOnly: true },
      { from: './reexport', typeOnly: false },
      { from: './side-effect', typeOnly: false },
      { from: './lazy', typeOnly: false },
      { from: 'node:fs', typeOnly: false }
    ])
  })
})
