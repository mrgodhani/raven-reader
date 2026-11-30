// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Architecture rule for the right-to-left work: the renderer's global stylesheets use logical
// properties, so the article body's quotes and lists follow its direction. This lives beside the
// main-process tests because it reads files from disk, which the renderer's TypeScript project
// (no Node types) can't; under Vitest a `?raw` import of a .css file comes back empty.

const ASSETS = fileURLToPath(new URL('../renderer/src/assets/', import.meta.url))
const STYLESHEETS: Readonly<Record<string, string>> = Object.fromEntries(
  readdirSync(ASSETS)
    .filter((file) => file.endsWith('.css'))
    .map((file) => [file, readFileSync(join(ASSETS, file), 'utf8')])
)

/** Physical left/right in one stylesheet, comments ignored. Symmetric shorthands are fine. */
function physicalCss(source: string): string[] {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '')
  const found: string[] = []
  const simple = [
    /\b(?:margin|padding|scroll-margin|scroll-padding)-(?:left|right)\s*:/g,
    /\bborder-(?:left|right)(?:-[a-z]+)?\s*:/g,
    /\bborder-(?:top|bottom)-(?:left|right)-radius\s*:/g,
    /\btext-align\s*:\s*(?:left|right)\b/g,
    /\bfloat\s*:\s*(?:left|right)\b/g,
    /(?:^|[{;\s])(?:left|right)\s*:/gm
  ]
  for (const pattern of simple) for (const m of css.matchAll(pattern)) found.push(m[0].trim())
  // margin and padding with four values name the left and right sides separately.
  for (const m of css.matchAll(/\b(margin|padding)\s*:\s*([^;{}]+);/g)) {
    const values = m[2].trim().split(/\s+/)
    if (values.length === 4 && values[1] !== values[3]) found.push(m[0].trim())
  }
  return found
}

describe('physicalCss', () => {
  it('flags physical sides and asymmetric four-value shorthands', () => {
    expect(physicalCss('a { padding-left: 1em; }')).toHaveLength(1)
    expect(physicalCss('a { border-left: 2px solid red; }')).toHaveLength(1)
    expect(physicalCss('a { padding: 0.1em 0 0.1em 1.1em; }')).toHaveLength(1)
    expect(physicalCss('a { text-align: right; }')).toHaveLength(1)
    expect(physicalCss('a { position: absolute; left: 0; }')).toHaveLength(1)
  })

  it('accepts logical properties, symmetric shorthands and comments', () => {
    expect(physicalCss('a { padding-inline-start: 1em; border-inline-start: 2px solid; }')).toEqual(
      []
    )
    expect(physicalCss('a { padding: 0 1em 0 1em; margin: 0 auto; }')).toEqual([])
    expect(physicalCss('/* padding-left: 1em */ a { color: red; }')).toEqual([])
  })
})

describe('global stylesheets', () => {
  it('finds them, with their content', () => {
    expect(STYLESHEETS['main.css']?.length).toBeGreaterThan(1000)
  })

  it.each(Object.keys(STYLESHEETS))(
    '%s uses logical properties, not physical left and right',
    (name) => {
      expect(physicalCss(STYLESHEETS[name])).toEqual([])
    }
  )
})
