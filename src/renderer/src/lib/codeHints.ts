// Language hints for code blocks. Feeds and pages label code in many ways (`language-x`,
// `highlight-source-x`, `brush: x`, `data-lang`...), and Readability and the sanitiser drop
// classes, so the hint is read first and carried on the `pre` as one normalised `data-lang`
// (a highlight.js language name, shaped /^[a-z0-9+#._-]{1,32}$/).

const ALIASES: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  node: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  'c++': 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  'c#': 'csharp',
  cs: 'csharp',
  yml: 'yaml',
  py: 'python',
  python3: 'python',
  rb: 'ruby',
  rs: 'rust',
  golang: 'go',
  kt: 'kotlin',
  htm: 'xml',
  html: 'xml',
  xhtml: 'xml',
  svg: 'xml',
  rss: 'xml',
  vue: 'xml',
  md: 'markdown',
  pl: 'perl',
  ps1: 'powershell',
  pwsh: 'powershell',
  objc: 'objectivec',
  'objective-c': 'objectivec',
  docker: 'dockerfile',
  tex: 'latex',
  patch: 'diff',
  jsonc: 'json',
  json5: 'json',
  psql: 'sql',
  mysql: 'sql',
  postgresql: 'sql',
  styl: 'stylus'
}

const NAMES = new Set([
  'bash',
  'c',
  'cpp',
  'csharp',
  'css',
  'diff',
  'dockerfile',
  'elixir',
  'erlang',
  'go',
  'graphql',
  'haskell',
  'ini',
  'java',
  'javascript',
  'json',
  'kotlin',
  'latex',
  'less',
  'lua',
  'makefile',
  'markdown',
  'nginx',
  'objectivec',
  'perl',
  'php',
  'powershell',
  'python',
  'r',
  'ruby',
  'rust',
  'scala',
  'scss',
  'sql',
  'stylus',
  'swift',
  'toml',
  'typescript',
  'wasm',
  'xml',
  'yaml',
  'zig'
])

// Maps a hint to a highlight.js language name, or null when it isn't one we know.
export function normaliseLanguage(hint: string): string | null {
  const key = hint.trim().toLowerCase()
  if (!key) return null
  const name = Object.hasOwn(ALIASES, key) ? ALIASES[key] : key
  return NAMES.has(name) ? name : null
}

const CLASS_HINT = /(?:^|\s)(?:language|lang|highlight-source)-([^\s]+)/gi
const BRUSH_HINT = /(?:^|\s)brush:\s*([^\s;]+)/gi

// The first hint on this element that names a known language.
function hintOf(el: Element | null): string | null {
  if (!el) return null
  const candidates: string[] = []
  const cls = el.getAttribute('class') ?? ''
  for (const m of cls.matchAll(CLASS_HINT)) candidates.push(m[1])
  for (const m of cls.matchAll(BRUSH_HINT)) candidates.push(m[1])
  for (const attr of ['data-lang', 'data-language']) {
    const v = el.getAttribute(attr)
    if (v) candidates.push(v)
  }
  for (const c of candidates) {
    const name = normaliseLanguage(c)
    if (name) return name
  }
  return null
}

// Writes one normalised `data-lang` on each `pre`, in place, from hints on the `pre`, its `code`
// child and its nearest wrapper (in that order). A `pre` with no usable hint ends up with none.
export function readCodeHints(root: ParentNode): void {
  for (const pre of root.querySelectorAll('pre')) {
    const parent = pre.parentElement
    const wrapper = parent && parent !== root ? parent : null
    const name = hintOf(pre) ?? hintOf(pre.querySelector(':scope > code')) ?? hintOf(wrapper)
    if (name) pre.setAttribute('data-lang', name)
    else pre.removeAttribute('data-lang')
  }
}
