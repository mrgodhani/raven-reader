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

// ---- Typography by script (spec section 9) ----

/** Every simple rule in a stylesheet (nested at-rules are looked through): selectors and body. */
function rules(css: string): { selectors: string[]; body: string }[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: m[1].split(',').map((sel) => sel.trim().replace(/\s+/g, ' ')),
    body: m[2]
  }))
}

const main = (): string => STYLESHEETS['main.css'] ?? ''
const TAIL = ['ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif']
const SCRIPT_FACES: Readonly<Record<string, readonly string[]>> = {
  ja: [
    'Hiragino Sans',
    'Hiragino Kaku Gothic ProN',
    'Yu Gothic UI',
    'Meiryo UI',
    'Noto Sans CJK JP',
    'Noto Sans JP'
  ],
  'zh-CN': ['PingFang SC', 'Microsoft YaHei UI', 'Noto Sans CJK SC', 'Noto Sans SC'],
  'zh-TW': ['PingFang TC', 'Microsoft JhengHei UI', 'Noto Sans CJK TC', 'Noto Sans TC'],
  ar: ['SF Arabic', 'Geeza Pro', 'Segoe UI', 'Noto Sans Arabic', 'Noto Naskh Arabic']
}

function fontStack(lang: string): string[] | null {
  const rule = rules(main()).find((r) => r.selectors.includes(`:root:lang(${lang})`))
  const value = rule?.body.match(/--font-sans\s*:\s*([^;]+);?/)?.[1]
  return value ? value.split(',').map((f) => f.trim().replace(/^['"]|['"]$/g, '')) : null
}

describe('font stacks by script', () => {
  it('keeps Inter first in the default stack', () => {
    const theme = main().match(/--font-sans\s*:\s*([^;]+);/)?.[1] ?? ''
    expect(theme.split(',')[0].trim()).toBe("'Inter Variable'")
  })

  it.each(Object.entries(SCRIPT_FACES))(
    '%s: Inter first, then the platform faces in order, then the system tail',
    (lang, faces) => {
      expect(fontStack(lang)).toEqual(['Inter Variable', ...faces, ...TAIL])
    }
  )

  it('bundles no font files of its own for them', () => {
    expect(main()).not.toMatch(/@font-face/)
  })
})

describe('tracking by script', () => {
  const SCRIPTS = ['ja', 'zh-CN', 'zh-TW', 'ar']

  it('is reset to zero for every tracking utility in ja, zh-CN, zh-TW and ar', () => {
    for (const lang of SCRIPTS) {
      const rule = rules(main()).find((r) =>
        r.selectors.includes(`[class*='tracking-']:lang(${lang})`)
      )
      expect(rule, lang).toBeDefined()
      expect(rule?.body, lang).toMatch(/letter-spacing\s*:\s*0\s*;?/)
    }
  })

  it('does not reset it for English or the other languages', () => {
    const selectors = rules(main()).flatMap((r) => r.selectors)
    expect(selectors.filter((sel) => /:lang\((en|de|fr|es|ru|tr)/.test(sel))).toEqual([])
  })
})

describe('translated text is never restyled by the stylesheets', () => {
  it('uses no text-transform', () => {
    expect(main()).not.toMatch(/text-transform\s*:/)
  })

  it('uses italics only for a quotation inside an article', () => {
    const italic = rules(main()).filter((r) => /font-style\s*:\s*italic/.test(r.body))
    expect(italic.flatMap((r) => r.selectors)).toEqual(['.article-body blockquote'])
  })
})

describe('forced colors (Windows Contrast themes)', () => {
  const main = STYLESHEETS['main.css']
  const start = main.indexOf('@media (forced-colors: active)')
  const css = (start === -1 ? '' : main.slice(start)).replace(/\/\*[\s\S]*?\*\//g, '')

  it('has one forced-colors block', () => {
    expect(start).toBeGreaterThan(-1)
    expect(main.match(/@media \(forced-colors: active\)/g)).toHaveLength(1)
  })

  it.each([
    ['selected sidebar row', "[aria-current='page']"],
    ['selected article row', "[data-selected='true']"],
    ['focus ring', ':focus-visible'],
    ['unread dot', '[data-unread-dot]'],
    ['switch', "[data-slot='switch']"],
    ['switch, checked', "[data-state='checked']"],
    ['segmented control', "[aria-pressed='true']"]
  ])('covers the %s', (_name, selector) => {
    expect(css).toContain(selector)
  })

  it('uses system colours only', () => {
    const allowed =
      /^(Canvas|CanvasText|Highlight|HighlightText|ButtonText|ButtonFace|GrayText|transparent)$/
    const decls = [
      ...css.matchAll(
        /(?:^|[{;\s])(?:color|background|background-color|border-color|outline|outline-color|border|fill)\s*:\s*([^;}]+)/g
      )
    ]
    expect(decls.length).toBeGreaterThan(0)
    for (const [, value] of decls) {
      for (const word of value.trim().split(/\s+/)) {
        if (/^(\d|solid|none)/.test(word)) continue
        expect(word, value).toMatch(allowed)
      }
    }
  })
})
