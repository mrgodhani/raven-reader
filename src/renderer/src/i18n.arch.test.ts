// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parse } from '@vue/compiler-sfc'
import type { RootNode, TemplateChildNode } from '@vue/compiler-core'

// Architecture rules for the i18n work: invisible bidi characters in source, and, for the
// files enrolled below, physical left/right utilities, horizontal transforms without an
// `rtl:` counterpart, and static (untranslated) text.

// Paths relative to src/renderer/src. Every extraction task (8 to 12) appends the files it
// converts; Task 20 replaces this list with a glob over the renderer.
const ENROLLED: readonly string[] = [
  'components/settings/LanguagePicker.vue',
  'components/i18n/Trans.vue',
  'components/shell/Sidebar.vue',
  'components/shell/AccountSwitcher.vue',
  'components/shell/AppShell.vue',
  'components/shell/AccountMark.vue',
  'components/shell/FeedIcon.vue',
  'components/settings/SettingsPage.vue',
  'components/reader/ArticleList.vue',
  'components/reader/ArticleRow.vue',
  'components/reader/ListDisplayMenu.vue',
  'components/reader/ArticleView.vue',
  'components/reader/ReaderToolbar.vue',
  'components/reader/ReaderPane.vue',
  'components/reader/AudioPlayer.vue',
  'components/reader/VideoEmbed.vue',
  'components/reader/FileVideoPlayer.vue',
  'components/dialogs/AddFeedDialog.vue',
  'components/dialogs/EditFeedDialog.vue',
  'components/dialogs/FolderDialog.vue',
  'components/dialogs/ConfirmDialog.vue',
  'components/settings/FeedsSettings.vue',
  'components/settings/ImportExportSettings.vue',
  'components/settings/RefreshSettings.vue',
  'components/settings/ProxySettings.vue',
  'components/settings/AppearanceSettings.vue',
  'components/settings/AccountsSettings.vue',
  'components/settings/SettingsHeader.vue',
  'components/settings/SettingsGroup.vue',
  'App.vue'
]

// Static words allowed in an enrolled template. Punctuation and numbers always are.
const ALLOW_STATIC: readonly string[] = [
  'Raven', // the brand, kept in Latin script in every language
  // The dev-only pseudo-locale group in LanguagePicker: a developer tool, not translated.
  'Development',
  // Protocol names in the proxy settings: technical tokens, the same in every language.
  'HTTP',
  'HTTPS',
  'SOCKS5'
]

const TEXT_ATTRIBUTES = [
  'label',
  'title',
  'placeholder',
  'aria-label',
  'alt',
  'description',
  'hint'
]

// ---- Rule a: raw bidi control characters ----

const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g

function countBidiControls(source: string): number {
  return source.match(BIDI_CONTROLS)?.length ?? 0
}

// ---- Rule b: logical utilities, rtl: counterparts, no static text ----

interface Finding {
  readonly rule: string
  readonly detail: string
}

/** The utility without its variants (`md:`, `hover:`, `data-[x]:`), `!` and negative sign. */
function baseUtility(token: string): string {
  let depth = 0
  let cut = 0
  for (let i = 0; i < token.length; i++) {
    const ch = token[i]
    if (ch === '[') depth++
    else if (ch === ']') depth--
    else if (ch === ':' && depth === 0) cut = i + 1
  }
  return token.slice(cut).replace(/^!/, '').replace(/^-/, '')
}

const PHYSICAL =
  /^(p[lr]|m[lr]|left|right|border-[lr]|rounded-(l|r|tl|tr|bl|br)|space-x|scroll-[mp][lr]|text-(left|right))(-|$)/

function splitClasses(classText: string): string[] {
  return classText.split(/\s+/).filter(Boolean)
}

function physicalUtilities(classText: string): string[] {
  return splitClasses(classText).filter((token) => PHYSICAL.test(baseUtility(token)))
}

const HORIZONTAL = /^(translate-x|slide-in-from-(left|right))(-|$)/

function hasRtlVariant(token: string): boolean {
  return /(^|:)rtl:/.test(token) || token.startsWith('rtl:')
}

/** Horizontal transforms in one element's classes, unless an `rtl:` one sits beside them. */
function horizontalTransformProblems(classText: string): string[] {
  const tokens = splitClasses(classText)
  const horizontal = tokens.filter((t) => HORIZONTAL.test(baseUtility(t)))
  const countered = horizontal.some(hasRtlVariant)
  return countered ? [] : horizontal
}

/** The class names inside the string literals of a `:class` expression. */
function classTokens(expression: string): string[] {
  const out: string[] = []
  for (const match of expression.matchAll(/(['"`])((?:\\.|(?!\1)[\s\S])*)\1/g)) {
    // A template literal's `${…}` parts are code, not class names.
    out.push(...splitClasses(match[2].replace(/\$\{[^}]*\}/g, ' ')))
  }
  return out
}

// Translated text is never restyled: no case change (Turkish dotted İ, German ß) and no italics
// (they have no place in Arabic or CJK). Article content styles itself in main.css.
const TEXT_STYLE = /^(uppercase|lowercase|capitalize|normal-case|italic|not-italic)$/

function textStyleUtilities(classText: string): string[] {
  return splitClasses(classText).filter((token) => TEXT_STYLE.test(baseUtility(token)))
}

const HAS_LETTER = /\p{L}/u

function staticTextProblem(text: string): boolean {
  const trimmed = text.trim()
  return HAS_LETTER.test(trimmed) && !ALLOW_STATIC.includes(trimmed)
}

// Icons whose meaning depends on which way they point: they mirror in a right-to-left layout.
// (Play, search and the Raven mark are not here: they never mirror.)
const DIRECTIONAL_ICONS: ReadonlySet<string> = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUpRight',
  'ChevronLeft',
  'ChevronRight',
  'ChevronsLeft',
  'ChevronsRight',
  'ExternalLink',
  'CornerDownLeft',
  'CornerDownRight',
  'Undo',
  'Redo',
  'Reply',
  'Forward'
])
const MIRROR = /(^|:)rtl:-scale-x-100$/

const ELEMENT = 1
const TEXT = 2
const ATTRIBUTE = 6
const DIRECTIVE = 7

function walk(nodes: readonly TemplateChildNode[], findings: Finding[]): void {
  for (const node of nodes) {
    if (node.type === TEXT) {
      if (staticTextProblem(node.content)) {
        findings.push({ rule: 'static-text', detail: node.content.trim() })
      }
      continue
    }
    if (node.type !== ELEMENT) {
      // v-if, v-for and slot wrappers hold their own children.
      if ('children' in node && Array.isArray(node.children)) {
        walk(node.children as TemplateChildNode[], findings)
      }
      if ('branches' in node) {
        for (const branch of node.branches) walk(branch.children, findings)
      }
      continue
    }
    const classes: string[] = []
    for (const prop of node.props) {
      if (prop.type === ATTRIBUTE) {
        const value = prop.value?.content ?? ''
        if (prop.name === 'class') classes.push(...splitClasses(value))
        else if (TEXT_ATTRIBUTES.includes(prop.name) && staticTextProblem(value)) {
          findings.push({ rule: 'static-text', detail: `${prop.name}="${value}"` })
        }
      } else if (prop.type === DIRECTIVE && prop.name === 'bind') {
        const arg = prop.arg && 'content' in prop.arg ? prop.arg.content : ''
        if (arg === 'class' && prop.exp) classes.push(...classTokens(prop.exp.loc.source))
      }
    }
    const text = classes.join(' ')
    for (const token of textStyleUtilities(text))
      findings.push({ rule: 'text-style', detail: token })
    if (DIRECTIONAL_ICONS.has(node.tag) && !classes.some((c) => MIRROR.test(c))) {
      findings.push({ rule: 'directional-icon', detail: node.tag })
    }
    for (const token of physicalUtilities(text)) findings.push({ rule: 'physical', detail: token })
    for (const token of horizontalTransformProblems(text)) {
      findings.push({ rule: 'transform', detail: token })
    }
    walk(node.children, findings)
  }
}

/** Every rule-b finding in the `<template>` of one single-file component. */
function checkTemplate(source: string): Finding[] {
  const { descriptor } = parse(source)
  const ast: RootNode | undefined = descriptor.template?.ast
  const findings: Finding[] = []
  if (ast) walk(ast.children, findings)
  return findings
}

describe('countBidiControls', () => {
  it('counts every character from U+202A to U+202E and U+2066 to U+2069', () => {
    const all = [
      '\u202A',
      '\u202B',
      '\u202C',
      '\u202D',
      '\u202E',
      '\u2066',
      '\u2067',
      '\u2068',
      '\u2069'
    ]
    for (const ch of all)
      expect(countBidiControls(`a${ch}b`), ch.charCodeAt(0).toString(16)).toBe(1)
    expect(countBidiControls(all.join(''))).toBe(9)
  })

  it('ignores ordinary text, including Arabic, and the neighbouring U+200E/U+200F marks', () => {
    expect(countBidiControls('plain, العربية, ‎‏, \\u2068')).toBe(0)
  })
})

describe('physicalUtilities', () => {
  it.each([
    'pl-2',
    'pr-4',
    'ml-auto',
    'mr-1',
    'left-0',
    'right-2',
    'text-left',
    'text-right',
    'border-l',
    'border-r-2',
    'rounded-l-md',
    'rounded-r',
    'rounded-tl-lg',
    'rounded-tr',
    'rounded-bl',
    'rounded-br-sm',
    'space-x-2',
    '-ml-1',
    '-mr-2',
    'scroll-ml-2',
    'scroll-mr-2',
    'scroll-pl-2',
    'scroll-pr-2',
    'md:pl-2',
    'hover:-ml-1',
    'data-[state=open]:right-0',
    '!pr-1',
    'left-[3px]'
  ])('flags %s', (token) => {
    expect(physicalUtilities(`flex ${token} gap-2`)).toEqual([token])
  })

  it.each([
    'ps-2',
    'pe-4',
    'ms-2',
    'me-1',
    'start-0',
    'end-2',
    'text-start',
    'text-end',
    'border-s',
    'rounded-s-md',
    'rounded-lg',
    'leading-tight',
    'border-lime-500',
    'p-2',
    'px-3',
    'translate-y-1',
    'text-[14px]',
    'mx-auto'
  ])('allows %s', (token) => {
    expect(physicalUtilities(`flex ${token}`)).toEqual([])
  })
})

describe('horizontalTransformProblems', () => {
  it('flags translate-x and slide-in-from-left/right without an rtl: counterpart', () => {
    expect(horizontalTransformProblems('translate-x-1')).toEqual(['translate-x-1'])
    expect(horizontalTransformProblems('-translate-x-1')).toEqual(['-translate-x-1'])
    expect(horizontalTransformProblems('data-[side=left]:slide-in-from-right-2')).toEqual([
      'data-[side=left]:slide-in-from-right-2'
    ])
    expect(horizontalTransformProblems('slide-in-from-left')).toEqual(['slide-in-from-left'])
  })

  it('accepts them next to an rtl: counterpart on the same element', () => {
    expect(horizontalTransformProblems('translate-x-1 rtl:-translate-x-1')).toEqual([])
    expect(horizontalTransformProblems('slide-in-from-left-2 rtl:slide-in-from-right-2')).toEqual(
      []
    )
  })

  it('ignores vertical transforms', () => {
    expect(horizontalTransformProblems('translate-y-1 slide-in-from-top-2')).toEqual([])
  })
})

describe('classTokens', () => {
  it('reads the string literals of a :class expression', () => {
    expect(classTokens(`cond ? 'pl-2 flex' : "mr-1"`).sort()).toEqual(['flex', 'mr-1', 'pl-2'])
    expect(classTokens('[`a ${x} b`, { "c-d": on }]').sort()).toEqual(['a', 'b', 'c-d'])
  })
})

describe('checkTemplate', () => {
  const sfc = (template: string): string => `<template>${template}</template>`
  const rules = (template: string): string[] => checkTemplate(sfc(template)).map((f) => f.rule)

  it('passes a template that only uses logical classes and interpolated text', () => {
    expect(rules('<p class="ps-2 text-start">{{ t("a") }}</p>')).toEqual([])
  })

  it('flags a physical utility in a class attribute and in a :class expression', () => {
    expect(rules('<p class="pl-2"></p>')).toEqual(['physical'])
    expect(rules(`<p :class="on ? 'text-left' : ''"></p>`)).toEqual(['physical'])
    expect(rules('<p :class="{ \'md:pr-2\': on }"></p>')).toEqual(['physical'])
  })

  it('flags a horizontal transform without rtl: and accepts one with it', () => {
    expect(rules('<p class="translate-x-1"></p>')).toEqual(['transform'])
    expect(rules('<p class="translate-x-1 rtl:-translate-x-1"></p>')).toEqual([])
  })

  it('flags static text and static text attributes with letters', () => {
    expect(rules('<p>Hello</p>')).toEqual(['static-text'])
    expect(rules('<p>  Hello {{ x }} </p>')).toEqual(['static-text'])
    for (const name of TEXT_ATTRIBUTES) {
      expect(rules(`<b ${name}="Close"></b>`), name).toEqual(['static-text'])
    }
  })

  it('allows bound attributes, punctuation, numbers and the allow-listed words', () => {
    expect(rules('<b :aria-label="t(\'x\')" :title="x"></b>')).toEqual([])
    expect(rules('<p>{{ a }} · {{ b }} 12 …</p>')).toEqual([])
    expect(rules('<p>Raven</p>')).toEqual([])
    expect(rules('<p>Development</p>')).toEqual([])
    expect(rules('<b aria-label="12" title="•"></b>')).toEqual([])
  })

  it('does not treat other attributes as copy', () => {
    expect(rules('<b data-action="subscribe" lang="de" dir="rtl" type="button"></b>')).toEqual([])
  })

  it('looks inside nested elements and v-if branches', () => {
    expect(rules('<div><template v-if="x"><i>Oops</i></template></div>')).toEqual(['static-text'])
  })

  it('reports nothing for a file without a template', () => {
    expect(checkTemplate('<script setup lang="ts">const a = 1</script>')).toEqual([])
  })
})

// ---- The real sources ----

// Vite leaves the importing file out of its own glob, so this file can't scan itself: it
// keeps its bidi controls as \u escapes, like every other file.
const RAW = import.meta.glob<string>('../../**/*.{ts,vue}', {
  query: '?raw',
  eager: true,
  import: 'default'
})

// Vite writes this folder's own files as './x'; every key becomes a path from `src/`.
const SOURCES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(RAW).map(([key, source]) => [
    key.startsWith('./') ? `renderer/src/${key.slice(2)}` : key.replace('../../', ''),
    source
  ])
)

describe('the source tree', () => {
  it('finds the sources it is meant to scan', () => {
    const names = Object.keys(SOURCES)
    expect(names.some((n) => n.startsWith('main/'))).toBe(true)
    expect(names.some((n) => n.startsWith('shared/'))).toBe(true)
    expect(names.some((n) => n.startsWith('preload/'))).toBe(true)
    expect(names.some((n) => n.startsWith('renderer/'))).toBe(true)
  })

  it('has no raw bidi control characters in any .ts or .vue file (use \\u escapes)', () => {
    const bad = Object.entries(SOURCES)
      .map(([name, source]) => `src/${name}: ${countBidiControls(source)}`)
      .filter((line) => !line.endsWith(': 0'))
    expect(bad).toEqual([])
  })
})

describe('enrolled files', () => {
  const rendererSources = (path: string): string | undefined => SOURCES[`renderer/src/${path}`]

  it('exist', () => {
    for (const path of ENROLLED) expect(rendererSources(path), path).toBeTypeOf('string')
  })

  it.each(ENROLLED)('%s has no physical utilities, bare transforms or static text', (path) => {
    const findings = checkTemplate(rendererSources(path) ?? '')
    expect(findings.map((f) => `${f.rule}: ${f.detail}`)).toEqual([])
  })
})

// The physical-utility and horizontal-transform rules, for every renderer file: the shadcn
// primitives in components/ui included. Static text is Task 20's rule and stays out of this one.
// A popup's entry animation keys off the physical side it opened on (`data-[side=left]:…`). That
// side is physical already, so the animation must not flip with the direction: the renderer-wide
// check lets these through, and nothing else.
const SIDE_KEYED = /(^|:)data-\[side=(left|right)\]:/

describe('SIDE_KEYED', () => {
  it('matches a transform keyed to the physical side a popup opened on', () => {
    expect(SIDE_KEYED.test('data-[side=left]:slide-in-from-right-2')).toBe(true)
    expect(SIDE_KEYED.test('data-[side=right]:translate-x-1')).toBe(true)
    expect(SIDE_KEYED.test('md:data-[side=left]:-translate-x-1')).toBe(true)
  })

  it('does not match other variants, or the vertical sides', () => {
    expect(SIDE_KEYED.test('translate-x-1')).toBe(false)
    expect(SIDE_KEYED.test('data-[state=checked]:translate-x-1')).toBe(false)
    expect(SIDE_KEYED.test('data-[side=top]:slide-in-from-bottom-2')).toBe(false)
    expect(SIDE_KEYED.test('rtl:data-[orientation=vertical]:translate-x-1')).toBe(false)
  })
})

describe('the whole renderer', () => {
  const rendererVue = Object.keys(SOURCES)
    .filter((name) => name.startsWith('renderer/src/') && name.endsWith('.vue'))
    .sort()
  const uiScripts = Object.keys(SOURCES)
    .filter(
      (name) => /^renderer\/src\/components\/ui\/.*\.ts$/.test(name) && !name.endsWith('.test.ts')
    )
    .sort()

  it('finds the components it is meant to scan', () => {
    expect(rendererVue.some((n) => n.includes('/components/ui/switch/'))).toBe(true)
    expect(rendererVue.some((n) => n.includes('/components/shell/'))).toBe(true)
    expect(uiScripts.some((n) => n.endsWith('/button/index.ts'))).toBe(true)
  })

  it.each(rendererVue)('%s has no physical utilities or bare horizontal transforms', (name) => {
    const findings = checkTemplate(SOURCES[name]).filter(
      (f) => f.rule !== 'static-text' && !(f.rule === 'transform' && SIDE_KEYED.test(f.detail))
    )
    expect(findings.map((f) => `${f.rule}: ${f.detail}`)).toEqual([])
  })

  // Variant classes (buttonVariants and the like) live in plain scripts, outside any template.
  it.each(uiScripts)('%s has no physical utilities in its class strings', (name) => {
    const tokens = classTokens(SOURCES[name])
    expect(physicalUtilities(tokens.join(' '))).toEqual([])
    expect(
      horizontalTransformProblems(tokens.join(' ')).filter((t) => !SIDE_KEYED.test(t))
    ).toEqual([])
  })
})

describe('directional icons', () => {
  const check = (template: string) =>
    checkTemplate(`<template>${template}</template>`).filter((f) => f.rule === 'directional-icon')

  it('flags a directional icon that does not mirror in right-to-left', () => {
    expect(check('<ChevronRight class="size-4" />')).toEqual([
      { rule: 'directional-icon', detail: 'ChevronRight' }
    ])
    expect(check('<ArrowLeft />')).toHaveLength(1)
    expect(check('<ExternalLink class="size-3.5" />')).toHaveLength(1)
  })

  it('accepts one that carries the mirror, statically or in a bound class', () => {
    expect(check('<ArrowLeft class="size-4 rtl:-scale-x-100" />')).toEqual([])
    expect(check(`<ChevronRight :class="open ? 'rotate-90' : 'rtl:-scale-x-100'" />`)).toEqual([])
    expect(check('<ChevronRight class="ms-auto rtl:-scale-x-100" />')).toEqual([])
  })

  it('leaves icons that never mirror alone', () => {
    expect(check('<Search class="size-4" /><Play /><Rss />')).toEqual([])
  })
})

describe('textStyleUtilities', () => {
  it('flags case changes and italics', () => {
    expect(textStyleUtilities('uppercase text-sm')).toEqual(['uppercase'])
    expect(textStyleUtilities('md:italic lowercase capitalize normal-case')).toEqual([
      'md:italic',
      'lowercase',
      'capitalize',
      'normal-case'
    ])
  })

  it('leaves everything else alone', () => {
    expect(textStyleUtilities('font-semibold tracking-tight underline')).toEqual([])
  })
})
