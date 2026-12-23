// Code blocks in article bodies: the block markup (a string stage, run once per render) and the
// colouring (a DOM stage, run after each render, sliced so it never holds up scrolling).
//
// Everything here is built from a block's text content. The publisher's markup inside a `pre`
// never reaches the page, and the only classes in the output are Raven's own and `hljs-*`.

import hljs from 'highlight.js/lib/core'
import type { LanguageFn, Mode } from 'highlight.js'

type Grammar = () => Promise<{ default: LanguageFn }>

// Every grammar highlight.js ships, by its file name (the name `data-lang` carries), with its
// display name and a loader. Each loader is its own chunk, fetched only when a block needs it.
// Three grammars carry no name of their own; theirs are written here. `highlight.test.ts` checks
// the table against highlight.js, so an upgrade that adds or renames a grammar fails there.
const GRAMMARS: Record<string, [name: string, load: Grammar]> = {
  '1c': ['1C:Enterprise', () => import('highlight.js/lib/languages/1c')],
  abnf: ['Augmented Backus-Naur Form', () => import('highlight.js/lib/languages/abnf')],
  accesslog: ['Apache Access Log', () => import('highlight.js/lib/languages/accesslog')],
  actionscript: ['ActionScript', () => import('highlight.js/lib/languages/actionscript')],
  ada: ['Ada', () => import('highlight.js/lib/languages/ada')],
  angelscript: ['AngelScript', () => import('highlight.js/lib/languages/angelscript')],
  apache: ['Apache config', () => import('highlight.js/lib/languages/apache')],
  applescript: ['AppleScript', () => import('highlight.js/lib/languages/applescript')],
  arcade: ['ArcGIS Arcade', () => import('highlight.js/lib/languages/arcade')],
  arduino: ['Arduino', () => import('highlight.js/lib/languages/arduino')],
  armasm: ['ARM Assembly', () => import('highlight.js/lib/languages/armasm')],
  asciidoc: ['AsciiDoc', () => import('highlight.js/lib/languages/asciidoc')],
  aspectj: ['AspectJ', () => import('highlight.js/lib/languages/aspectj')],
  autohotkey: ['AutoHotkey', () => import('highlight.js/lib/languages/autohotkey')],
  autoit: ['AutoIt', () => import('highlight.js/lib/languages/autoit')],
  avrasm: ['AVR Assembly', () => import('highlight.js/lib/languages/avrasm')],
  awk: ['Awk', () => import('highlight.js/lib/languages/awk')],
  axapta: ['X++', () => import('highlight.js/lib/languages/axapta')],
  bash: ['Bash', () => import('highlight.js/lib/languages/bash')],
  basic: ['BASIC', () => import('highlight.js/lib/languages/basic')],
  bnf: ['Backus–Naur Form', () => import('highlight.js/lib/languages/bnf')],
  brainfuck: ['Brainfuck', () => import('highlight.js/lib/languages/brainfuck')],
  c: ['C', () => import('highlight.js/lib/languages/c')],
  cal: ['C/AL', () => import('highlight.js/lib/languages/cal')],
  capnproto: ['Cap’n Proto', () => import('highlight.js/lib/languages/capnproto')],
  ceylon: ['Ceylon', () => import('highlight.js/lib/languages/ceylon')],
  clean: ['Clean', () => import('highlight.js/lib/languages/clean')],
  'clojure-repl': ['Clojure REPL', () => import('highlight.js/lib/languages/clojure-repl')],
  clojure: ['Clojure', () => import('highlight.js/lib/languages/clojure')],
  cmake: ['CMake', () => import('highlight.js/lib/languages/cmake')],
  coffeescript: ['CoffeeScript', () => import('highlight.js/lib/languages/coffeescript')],
  coq: ['Rocq', () => import('highlight.js/lib/languages/coq')],
  cos: ['Caché Object Script', () => import('highlight.js/lib/languages/cos')],
  cpp: ['C++', () => import('highlight.js/lib/languages/cpp')],
  crmsh: ['crmsh', () => import('highlight.js/lib/languages/crmsh')],
  crystal: ['Crystal', () => import('highlight.js/lib/languages/crystal')],
  csharp: ['C#', () => import('highlight.js/lib/languages/csharp')],
  csp: ['CSP', () => import('highlight.js/lib/languages/csp')],
  css: ['CSS', () => import('highlight.js/lib/languages/css')],
  d: ['D', () => import('highlight.js/lib/languages/d')],
  dart: ['Dart', () => import('highlight.js/lib/languages/dart')],
  delphi: ['Delphi', () => import('highlight.js/lib/languages/delphi')],
  diff: ['Diff', () => import('highlight.js/lib/languages/diff')],
  django: ['Django', () => import('highlight.js/lib/languages/django')],
  dns: ['DNS Zone', () => import('highlight.js/lib/languages/dns')],
  dockerfile: ['Dockerfile', () => import('highlight.js/lib/languages/dockerfile')],
  dos: ['Batch file (DOS)', () => import('highlight.js/lib/languages/dos')],
  dsconfig: ['dsconfig', () => import('highlight.js/lib/languages/dsconfig')],
  dts: ['Device Tree', () => import('highlight.js/lib/languages/dts')],
  dust: ['Dust', () => import('highlight.js/lib/languages/dust')],
  ebnf: ['Extended Backus-Naur Form', () => import('highlight.js/lib/languages/ebnf')],
  elixir: ['Elixir', () => import('highlight.js/lib/languages/elixir')],
  elm: ['Elm', () => import('highlight.js/lib/languages/elm')],
  erb: ['ERB', () => import('highlight.js/lib/languages/erb')],
  'erlang-repl': ['Erlang REPL', () => import('highlight.js/lib/languages/erlang-repl')],
  erlang: ['Erlang', () => import('highlight.js/lib/languages/erlang')],
  excel: ['Excel formulae', () => import('highlight.js/lib/languages/excel')],
  fix: ['FIX', () => import('highlight.js/lib/languages/fix')],
  flix: ['Flix', () => import('highlight.js/lib/languages/flix')],
  fortran: ['Fortran', () => import('highlight.js/lib/languages/fortran')],
  freedesktop: ['FreeDesktop config', () => import('highlight.js/lib/languages/freedesktop')],
  fsharp: ['F#', () => import('highlight.js/lib/languages/fsharp')],
  gams: ['GAMS', () => import('highlight.js/lib/languages/gams')],
  gauss: ['GAUSS', () => import('highlight.js/lib/languages/gauss')],
  gcode: ['G-code (ISO 6983)', () => import('highlight.js/lib/languages/gcode')],
  gherkin: ['Gherkin', () => import('highlight.js/lib/languages/gherkin')],
  glsl: ['GLSL', () => import('highlight.js/lib/languages/glsl')],
  gml: ['GML', () => import('highlight.js/lib/languages/gml')],
  go: ['Go', () => import('highlight.js/lib/languages/go')],
  golo: ['Golo', () => import('highlight.js/lib/languages/golo')],
  gradle: ['Gradle', () => import('highlight.js/lib/languages/gradle')],
  graphql: ['GraphQL', () => import('highlight.js/lib/languages/graphql')],
  groovy: ['Groovy', () => import('highlight.js/lib/languages/groovy')],
  haml: ['HAML', () => import('highlight.js/lib/languages/haml')],
  handlebars: ['Handlebars', () => import('highlight.js/lib/languages/handlebars')],
  haskell: ['Haskell', () => import('highlight.js/lib/languages/haskell')],
  haxe: ['Haxe', () => import('highlight.js/lib/languages/haxe')],
  hsp: ['HSP', () => import('highlight.js/lib/languages/hsp')],
  http: ['HTTP', () => import('highlight.js/lib/languages/http')],
  hy: ['Hy', () => import('highlight.js/lib/languages/hy')],
  inform7: ['Inform 7', () => import('highlight.js/lib/languages/inform7')],
  ini: ['TOML, also INI', () => import('highlight.js/lib/languages/ini')],
  irpf90: ['IRPF90', () => import('highlight.js/lib/languages/irpf90')],
  isbl: ['ISBL', () => import('highlight.js/lib/languages/isbl')],
  java: ['Java', () => import('highlight.js/lib/languages/java')],
  javascript: ['JavaScript', () => import('highlight.js/lib/languages/javascript')],
  'jboss-cli': ['JBoss CLI', () => import('highlight.js/lib/languages/jboss-cli')],
  json: ['JSON', () => import('highlight.js/lib/languages/json')],
  'julia-repl': ['Julia REPL', () => import('highlight.js/lib/languages/julia-repl')],
  julia: ['Julia', () => import('highlight.js/lib/languages/julia')],
  kotlin: ['Kotlin', () => import('highlight.js/lib/languages/kotlin')],
  lasso: ['Lasso', () => import('highlight.js/lib/languages/lasso')],
  latex: ['LaTeX', () => import('highlight.js/lib/languages/latex')],
  ldif: ['LDIF', () => import('highlight.js/lib/languages/ldif')],
  leaf: ['Leaf', () => import('highlight.js/lib/languages/leaf')],
  less: ['Less', () => import('highlight.js/lib/languages/less')],
  lisp: ['Lisp', () => import('highlight.js/lib/languages/lisp')],
  livecodeserver: ['LiveCode', () => import('highlight.js/lib/languages/livecodeserver')],
  livescript: ['LiveScript', () => import('highlight.js/lib/languages/livescript')],
  llvm: ['LLVM IR', () => import('highlight.js/lib/languages/llvm')],
  lsl: ['LSL (Linden Scripting Language)', () => import('highlight.js/lib/languages/lsl')],
  lua: ['Lua', () => import('highlight.js/lib/languages/lua')],
  makefile: ['Makefile', () => import('highlight.js/lib/languages/makefile')],
  markdown: ['Markdown', () => import('highlight.js/lib/languages/markdown')],
  mathematica: ['Mathematica', () => import('highlight.js/lib/languages/mathematica')],
  matlab: ['Matlab', () => import('highlight.js/lib/languages/matlab')],
  maxima: ['Maxima', () => import('highlight.js/lib/languages/maxima')],
  mel: ['MEL', () => import('highlight.js/lib/languages/mel')],
  mercury: ['Mercury', () => import('highlight.js/lib/languages/mercury')],
  mipsasm: ['MIPS Assembly', () => import('highlight.js/lib/languages/mipsasm')],
  mizar: ['Mizar', () => import('highlight.js/lib/languages/mizar')],
  mojolicious: ['Mojolicious', () => import('highlight.js/lib/languages/mojolicious')],
  monkey: ['Monkey', () => import('highlight.js/lib/languages/monkey')],
  moonscript: ['MoonScript', () => import('highlight.js/lib/languages/moonscript')],
  n1ql: ['N1QL', () => import('highlight.js/lib/languages/n1ql')],
  nestedtext: ['Nested Text', () => import('highlight.js/lib/languages/nestedtext')],
  nginx: ['Nginx config', () => import('highlight.js/lib/languages/nginx')],
  nim: ['Nim', () => import('highlight.js/lib/languages/nim')],
  nix: ['Nix', () => import('highlight.js/lib/languages/nix')],
  'node-repl': ['Node REPL', () => import('highlight.js/lib/languages/node-repl')],
  nsis: ['NSIS', () => import('highlight.js/lib/languages/nsis')],
  objectivec: ['Objective-C', () => import('highlight.js/lib/languages/objectivec')],
  ocaml: ['OCaml', () => import('highlight.js/lib/languages/ocaml')],
  odin: ['Odin', () => import('highlight.js/lib/languages/odin')],
  openscad: ['OpenSCAD', () => import('highlight.js/lib/languages/openscad')],
  oxygene: ['Oxygene', () => import('highlight.js/lib/languages/oxygene')],
  parser3: ['Parser3', () => import('highlight.js/lib/languages/parser3')],
  perl: ['Perl', () => import('highlight.js/lib/languages/perl')],
  pf: ['Packet Filter config', () => import('highlight.js/lib/languages/pf')],
  pgsql: ['PostgreSQL', () => import('highlight.js/lib/languages/pgsql')],
  'php-template': ['PHP template', () => import('highlight.js/lib/languages/php-template')],
  php: ['PHP', () => import('highlight.js/lib/languages/php')],
  plaintext: ['Plain text', () => import('highlight.js/lib/languages/plaintext')],
  pony: ['Pony', () => import('highlight.js/lib/languages/pony')],
  powershell: ['PowerShell', () => import('highlight.js/lib/languages/powershell')],
  processing: ['Processing', () => import('highlight.js/lib/languages/processing')],
  profile: ['Python profiler', () => import('highlight.js/lib/languages/profile')],
  prolog: ['Prolog', () => import('highlight.js/lib/languages/prolog')],
  properties: ['.properties', () => import('highlight.js/lib/languages/properties')],
  protobuf: ['Protocol Buffers', () => import('highlight.js/lib/languages/protobuf')],
  puppet: ['Puppet', () => import('highlight.js/lib/languages/puppet')],
  purebasic: ['PureBASIC', () => import('highlight.js/lib/languages/purebasic')],
  'python-repl': ['Python REPL', () => import('highlight.js/lib/languages/python-repl')],
  python: ['Python', () => import('highlight.js/lib/languages/python')],
  q: ['Q', () => import('highlight.js/lib/languages/q')],
  qml: ['QML', () => import('highlight.js/lib/languages/qml')],
  r: ['R', () => import('highlight.js/lib/languages/r')],
  reasonml: ['ReasonML', () => import('highlight.js/lib/languages/reasonml')],
  rib: ['RenderMan RIB', () => import('highlight.js/lib/languages/rib')],
  roboconf: ['Roboconf', () => import('highlight.js/lib/languages/roboconf')],
  routeros: ['MikroTik RouterOS script', () => import('highlight.js/lib/languages/routeros')],
  rsl: ['RenderMan RSL', () => import('highlight.js/lib/languages/rsl')],
  ruby: ['Ruby', () => import('highlight.js/lib/languages/ruby')],
  ruleslanguage: [
    'Oracle Rules Language',
    () => import('highlight.js/lib/languages/ruleslanguage')
  ],
  rust: ['Rust', () => import('highlight.js/lib/languages/rust')],
  sas: ['SAS', () => import('highlight.js/lib/languages/sas')],
  scala: ['Scala', () => import('highlight.js/lib/languages/scala')],
  scheme: ['Scheme', () => import('highlight.js/lib/languages/scheme')],
  scilab: ['Scilab', () => import('highlight.js/lib/languages/scilab')],
  scss: ['SCSS', () => import('highlight.js/lib/languages/scss')],
  shell: ['Shell Session', () => import('highlight.js/lib/languages/shell')],
  smali: ['Smali', () => import('highlight.js/lib/languages/smali')],
  smalltalk: ['Smalltalk', () => import('highlight.js/lib/languages/smalltalk')],
  sml: ['SML (Standard ML)', () => import('highlight.js/lib/languages/sml')],
  sqf: ['SQF', () => import('highlight.js/lib/languages/sqf')],
  sql: ['SQL', () => import('highlight.js/lib/languages/sql')],
  stan: ['Stan', () => import('highlight.js/lib/languages/stan')],
  stata: ['Stata', () => import('highlight.js/lib/languages/stata')],
  step21: ['STEP Part 21', () => import('highlight.js/lib/languages/step21')],
  stylus: ['Stylus', () => import('highlight.js/lib/languages/stylus')],
  subunit: ['SubUnit', () => import('highlight.js/lib/languages/subunit')],
  swift: ['Swift', () => import('highlight.js/lib/languages/swift')],
  taggerscript: ['Tagger Script', () => import('highlight.js/lib/languages/taggerscript')],
  tap: ['Test Anything Protocol', () => import('highlight.js/lib/languages/tap')],
  tcl: ['Tcl', () => import('highlight.js/lib/languages/tcl')],
  thrift: ['Thrift', () => import('highlight.js/lib/languages/thrift')],
  tp: ['TP', () => import('highlight.js/lib/languages/tp')],
  twig: ['Twig', () => import('highlight.js/lib/languages/twig')],
  typescript: ['TypeScript', () => import('highlight.js/lib/languages/typescript')],
  vala: ['Vala', () => import('highlight.js/lib/languages/vala')],
  vbnet: ['Visual Basic .NET', () => import('highlight.js/lib/languages/vbnet')],
  'vbscript-html': ['VBScript in HTML', () => import('highlight.js/lib/languages/vbscript-html')],
  vbscript: ['VBScript', () => import('highlight.js/lib/languages/vbscript')],
  verilog: ['Verilog', () => import('highlight.js/lib/languages/verilog')],
  vhdl: ['VHDL', () => import('highlight.js/lib/languages/vhdl')],
  vim: ['Vim Script', () => import('highlight.js/lib/languages/vim')],
  wasm: ['WebAssembly', () => import('highlight.js/lib/languages/wasm')],
  wren: ['Wren', () => import('highlight.js/lib/languages/wren')],
  x86asm: ['Intel x86 Assembly', () => import('highlight.js/lib/languages/x86asm')],
  xl: ['XL', () => import('highlight.js/lib/languages/xl')],
  xml: ['HTML, XML', () => import('highlight.js/lib/languages/xml')],
  xquery: ['XQuery', () => import('highlight.js/lib/languages/xquery')],
  yaml: ['YAML', () => import('highlight.js/lib/languages/yaml')],
  zephir: ['Zephir', () => import('highlight.js/lib/languages/zephir')]
}

/** Display names of every highlight.js language, keyed by the name `data-lang` carries. */
export const LANGUAGE_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(GRAMMARS).map(([key, [name]]) => [key, name])
)

/** The language's display name, or '' when it isn't one Raven knows or names no language. */
export function languageDisplayName(language: string): string {
  if (language === 'plaintext' || !Object.hasOwn(GRAMMARS, language)) return ''
  return GRAMMARS[language][0]
}

/**
 * The languages an unlabelled block is guessed against: highlight.js's common set, in its own
 * order (which settles ties), less three. `plaintext` and `c` opt out of detection themselves.
 * `vbnet` is left out because it claims plain prose: on the fixtures it scored a 20-line English
 * passage at 27, higher than most real code, and took an SQL sample from SQL.
 */
export const GUESS_LANGUAGES: readonly string[] = [
  'xml',
  'bash',
  'cpp',
  'csharp',
  'css',
  'markdown',
  'diff',
  'ruby',
  'go',
  'graphql',
  'ini',
  'java',
  'javascript',
  'json',
  'kotlin',
  'less',
  'lua',
  'makefile',
  'perl',
  'objectivec',
  'php',
  'php-template',
  'python',
  'python-repl',
  'r',
  'rust',
  'scss',
  'shell',
  'sql',
  'swift',
  'yaml',
  'typescript',
  'wasm'
]

// A guess is accepted only when the winning grammar's relevance is high for the text's length.
// highlight.js's relevance grows with length, so a raw score can't separate code from prose: a
// long English passage outscored short YAML and diff samples. Relevance per 100 characters does.
// On the fixtures (`__fixtures__/code`), every code sample scores 3.6 or more (SQL lowest) and
// every prose, table, ASCII-art and unknown-language sample 2.8 or less (Haskell highest, as
// Java), so the line is drawn between them. A minimum raw score keeps a one-liner from passing
// on a lucky keyword.
const GUESS_MIN_DENSITY = 3.2
const GUESS_MIN_RELEVANCE = 8
// Guessing reads the start of a long block only; the whole block is then coloured as the winner.
const GUESS_SAMPLE_CHARS = 4_000

const MAX_LINES = 2_000
const MAX_CHARS = 100_000

// Work is done in slices of about this long, then the main thread is handed back. One grammar
// run on one block can't be split, which is why guessing and the size limits above exist.
const SLICE_MS = 12

const LANG_SHAPE = /^[a-z0-9+#._-]{1,32}$/

/** The language a `data-lang` value names, or null when it is malformed, unknown or plain text. */
function knownLanguage(value: string | null): string | null {
  if (!value || !LANG_SHAPE.test(value) || value === 'plaintext') return null
  return Object.hasOwn(GRAMMARS, value) ? value : null
}

// ---- String stage --------------------------------------------------------------------------

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Lucide's `copy` icon, drawn in Raven's markup. */
function copyIcon(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  const attrs: Record<string, string> = {
    width: '16',
    height: '16',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  }
  for (const [name, value] of Object.entries(attrs)) svg.setAttribute(name, value)
  const rect = doc.createElementNS(SVG_NS, 'rect')
  for (const [name, value] of Object.entries({ width: '14', height: '14', x: '8', y: '8' })) {
    rect.setAttribute(name, value)
  }
  rect.setAttribute('rx', '2')
  rect.setAttribute('ry', '2')
  const path = doc.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2')
  svg.append(rect, path)
  return svg
}

/** The block's text as the reader sees it: `br` is a line break, every other tag is dropped. */
function textOf(pre: Element): string {
  for (const br of Array.from(pre.querySelectorAll('br'))) br.replaceWith('\n')
  return pre.textContent ?? ''
}

/**
 * A publisher's line-number gutter laid out as its own table cell beside the code: a `pre` of
 * nothing but the numbers 1, 2, 3… in a cell whose row has another cell holding a `pre`.
 */
function isGutter(pre: Element): boolean {
  const cell = pre.parentElement
  if (!cell || cell.tagName !== 'TD') return false
  const numbers = (pre.textContent ?? '').trim().split(/\s+/)
  if (numbers.length < 2 || numbers.some((n, i) => n !== String(i + 1))) return false
  return Array.from(cell.parentElement?.children ?? []).some(
    (other) => other !== cell && other.querySelector('pre')
  )
}

function buildBlock(doc: Document, text: string, language: string | null, copy: string): Element {
  const wrapper = doc.createElement('div')
  wrapper.className = 'code-block'
  wrapper.setAttribute('dir', 'ltr')

  const strip = doc.createElement('div')
  strip.className = 'code-strip'
  const label = doc.createElement('span')
  label.className = 'code-lang'
  label.textContent = language ? languageDisplayName(language) : ''
  const button = doc.createElement('button')
  button.className = 'code-copy'
  button.setAttribute('type', 'button')
  button.setAttribute('data-copy', '')
  button.setAttribute('aria-label', copy)
  button.append(copyIcon(doc))
  strip.append(label, button)

  const pre = doc.createElement('pre')
  if (language) pre.setAttribute('data-lang', language)
  const code = doc.createElement('code')
  code.textContent = text
  pre.append(code)

  wrapper.append(strip, pre)
  return wrapper
}

/**
 * Wraps every `pre` in sanitised article HTML in Raven's code block: a strip with the language's
 * name (blank when `data-lang` names no known language) and a Copy button, then a `pre`
 * (made focusable by the reader only when it scrolls) holding the block's text and nothing else. Inline `code` is left alone. Run it once on
 * sanitised HTML, before bionic reading.
 */
export function decorateCodeBlocks(html: string, labels: { copy: string }): string {
  if (!/<pre[\s>/]/i.test(html)) return html
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  const outermost = Array.from(doc.body.querySelectorAll('pre')).filter(
    (pre) => !pre.parentElement?.closest('pre')
  )
  for (const pre of outermost) {
    if (isGutter(pre)) {
      pre.parentElement!.remove()
      continue
    }
    const language = knownLanguage(pre.getAttribute('data-lang'))
    pre.replaceWith(buildBlock(doc, textOf(pre), language, labels.copy))
  }
  return doc.body.innerHTML
}

// ---- DOM stage -----------------------------------------------------------------------------

interface Colouring {
  /** The language the block is coloured as, or null when it stays plain. */
  language: string | null
  /** highlight.js's markup for the block, or null when it stays plain. */
  html: string | null
}

// Results by language hint and code text, so a re-render (bionic on or off, switching between
// feed and full text) is coloured at once. Oldest entries go first once it is full.
const CACHE_LIMIT = 300
const cache = new Map<string, Colouring>()

function remember(key: string, result: Colouring): Colouring {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  cache.set(key, result)
  return result
}

// Tokens nearly every language has, so they say nothing about which one a block is in. Some
// highlight.js grammars give them a point each (11.13 began to in CSS, Kotlin, Swift, C++ and
// Python), enough for a timetable to pass as CSS and Go as Swift.
const SHARED_SCOPES = new Set(['number', 'property', 'title.function.invoke', 'function.dispatch'])

/**
 * Whether a mode says nothing about the language: a shared token, or an unnamed wrapper that only
 * looks ahead (`returnBegin`) and whose contents are then scored themselves. Counting both made
 * plain CSS score higher as Less.
 */
function isNoEvidence(mode: Mode): boolean {
  const scope: unknown = mode.scope ?? mode.className
  if (!scope) return Boolean(mode.returnBegin) && !mode.beginScope
  const names = typeof scope === 'object' ? Object.values(scope) : [scope]
  return names.every((name) => SHARED_SCOPES.has(name))
}

/**
 * The grammar with no relevance for modes that are no evidence, unless it sets one itself. Only
 * guessing reads relevance, so the colouring is the same. Modes highlight.js shares between
 * grammars are frozen, and already weigh what they should.
 */
function weighedForGuessing(grammar: LanguageFn): LanguageFn {
  return (api) => {
    const language = grammar(api)
    const seen = new Set<unknown>()
    const visit = (value: unknown): void => {
      if (!value || typeof value !== 'object' || seen.has(value)) return
      seen.add(value)
      if (Array.isArray(value)) return value.forEach(visit)
      const mode = value as Mode
      if (mode.relevance === undefined && !Object.isFrozen(mode) && isNoEvidence(mode)) {
        mode.relevance = 0
      }
      visit(mode.contains)
      visit(mode.variants)
      visit(mode.starts)
    }
    visit(language)
    return language
  }
}

const loading = new Map<string, Promise<boolean>>()

/** Loads and registers a grammar once. Resolves false if its chunk can't be loaded. */
function loadGrammar(language: string): Promise<boolean> {
  if (hljs.getLanguage(language)) return Promise.resolve(true)
  let pending = loading.get(language)
  if (!pending) {
    pending = GRAMMARS[language][1]().then(
      (mod) => {
        hljs.registerLanguage(language, weighedForGuessing(mod.default))
        return true
      },
      () => {
        loading.delete(language) // a later render may try again
        return false
      }
    )
    loading.set(language, pending)
  }
  return pending
}

let guessSet: Promise<string[]> | null = null

/** The guessing set, loaded as one batch the first time an unlabelled block needs it. */
function loadGuessSet(): Promise<string[]> {
  guessSet ??= Promise.all(GUESS_LANGUAGES.map(loadGrammar)).then(() =>
    GUESS_LANGUAGES.filter((name) => !hljs.getLanguage(name)?.disableAutodetect)
  )
  return guessSet
}

const SPAN_OPEN = /<span class="([^"]*)">/g
const ONLY_SPANS = /<(?!\/?span[\s>])/

/**
 * highlight.js escapes the text it is given, so its output holds only `span` tags. Sub-scope
 * classes (`function_`, `language-xml`) are dropped, leaving `hljs-*` alone; anything other
 * than a span would mean the output can't be trusted, and the block stays plain.
 */
function cleanMarkup(html: string): string | null {
  const cleaned = html.replace(SPAN_OPEN, (_match, classes: string) => {
    const kept = classes.split(/\s+/).filter((c) => /^hljs-[\w-]+$/.test(c))
    return kept.length ? `<span class="${kept.join(' ')}">` : '<span>'
  })
  return ONLY_SPANS.test(cleaned) ? null : cleaned
}

function tooLarge(text: string): boolean {
  if (text.length > MAX_CHARS) return true
  let lines = 1
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) {
    if (++lines > MAX_LINES) return true
  }
  return false
}

function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
  if (typeof scheduler?.yield === 'function') return scheduler.yield()
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** Hands the main thread back whenever the current slice has run its course. */
class Slicer {
  private start = performance.now()
  async pause(): Promise<void> {
    if (performance.now() - this.start < SLICE_MS) return
    await yieldToMain()
    this.start = performance.now()
  }
}

type Run = { signal?: AbortSignal; slicer: Slicer }

/** Runs each candidate grammar over the start of the text, one slice at a time, and keeps the best. */
async function guess(text: string, run: Run): Promise<string | null | undefined> {
  const candidates = await loadGuessSet()
  const sample = text.slice(0, GUESS_SAMPLE_CHARS)
  let best: { language: string; relevance: number } | null = null
  for (const language of candidates) {
    await run.slicer.pause()
    if (run.signal?.aborted) return undefined
    const { relevance } = hljs.highlight(sample, { language, ignoreIllegals: false })
    if (
      !best ||
      relevance > best.relevance ||
      // On a tie, prefer the language the other builds on (JavaScript over TypeScript).
      (relevance === best.relevance && hljs.getLanguage(best.language)?.supersetOf === language)
    ) {
      best = { language, relevance }
    }
  }
  if (!best || best.relevance < GUESS_MIN_RELEVANCE) return null
  return (best.relevance / sample.length) * 100 >= GUESS_MIN_DENSITY ? best.language : null
}

/** Works out a block's colouring. Resolves undefined when the run was aborted. */
async function colouringFor(
  text: string,
  hint: string | null,
  run: Run
): Promise<Colouring | undefined> {
  const key = `${hint ?? ''}\u0000${text}`
  const known = cache.get(key)
  if (known) return known
  if (!text.trim() || tooLarge(text)) return remember(key, { language: hint, html: null })

  let language = hint
  if (!language) {
    const guessed = await guess(text, run)
    if (guessed === undefined) return undefined
    if (!guessed) return remember(key, { language: null, html: null })
    language = guessed
  } else if (!(await loadGrammar(language))) {
    return { language, html: null } // not cached: the chunk may load on a later render
  }

  await run.slicer.pause()
  if (run.signal?.aborted) return undefined
  const { value } = hljs.highlight(text, { language, ignoreIllegals: true })
  return remember(key, { language, html: cleanMarkup(value) })
}

/**
 * Colours the code blocks `decorateCodeBlocks` made inside `root`. A labelled block is coloured
 * as its language, its grammar loaded on first need; an unlabelled one is guessed against the
 * common set and, if the guess is good enough, coloured and labelled. Blocks over 2,000 lines or
 * 100,000 characters stay plain. Work is sliced so no task runs long, and stops quietly when
 * `signal` aborts or a block leaves `root` (Vue re-rendered the body). Resolves when done.
 */
export async function colourCodeBlocks(root: HTMLElement, signal?: AbortSignal): Promise<void> {
  const run: Run = { signal, slicer: new Slicer() }
  for (const block of Array.from(root.querySelectorAll<HTMLElement>('.code-block'))) {
    if (signal?.aborted) return
    if (!root.contains(block)) continue
    const pre = block.querySelector(':scope > pre')
    const code = pre?.querySelector(':scope > code')
    if (!pre || !code || code.childElementCount > 0) continue // missing, or coloured already

    const text = code.textContent ?? ''
    const result = await colouringFor(text, knownLanguage(pre.getAttribute('data-lang')), run)
    if (!result) return
    if (!root.contains(block) || code.textContent !== text) continue

    if (result.html !== null) code.innerHTML = result.html
    const label = block.querySelector('.code-lang')
    if (label && !label.textContent && result.language) {
      label.textContent = languageDisplayName(result.language)
    }
  }
}
