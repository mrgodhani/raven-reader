// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { normaliseLanguage, readCodeHints } from './codeHints'

function run(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  readCodeHints(root)
  return root
}

const lang = (root: HTMLElement, i = 0): string | null =>
  root.querySelectorAll('pre')[i].getAttribute('data-lang')

describe('normaliseLanguage', () => {
  it.each([
    ['js', 'javascript'],
    ['JS', 'javascript'],
    ['ts', 'typescript'],
    ['sh', 'bash'],
    ['shell', 'bash'],
    ['c++', 'cpp'],
    ['yml', 'yaml'],
    ['py', 'python'],
    ['c#', 'csharp'],
    ['typescript', 'typescript'],
    ['  Rust ', 'rust']
  ])('%s -> %s', (hint, name) => {
    expect(normaliseLanguage(hint)).toBe(name)
  })

  it('returns null for unknown or empty names', () => {
    expect(normaliseLanguage('klingon')).toBeNull()
    expect(normaliseLanguage('')).toBeNull()
    expect(normaliseLanguage('constructor')).toBeNull()
    expect(normaliseLanguage('__proto__')).toBeNull()
  })
})

describe('readCodeHints', () => {
  it('reads language-x from the code child', () => {
    expect(lang(run('<pre><code class="language-ts">x</code></pre>'))).toBe('typescript')
  })

  it('reads lang-x and highlight-source-x from the pre', () => {
    expect(lang(run('<pre class="lang-py">x</pre>'))).toBe('python')
    expect(lang(run('<pre class="highlight-source-js">x</pre>'))).toBe('javascript')
  })

  it('reads the nearest wrapper', () => {
    const root = run('<div class="highlight highlight-source-rust"><pre>x</pre></div>')
    expect(lang(root)).toBe('rust')
  })

  it('reads brush: x', () => {
    expect(lang(run('<pre class="brush: sql; gutter: false">x</pre>'))).toBe('sql')
  })

  it('reads data-lang and data-language', () => {
    expect(lang(run('<pre data-lang="yml">x</pre>'))).toBe('yaml')
    expect(lang(run('<pre><code data-language="Go">x</code></pre>'))).toBe('go')
  })

  it('prefers the pre, then the code, then the wrapper', () => {
    const root = run(
      '<div class="language-css"><pre class="language-js"><code class="language-py">x</code></pre></div>'
    )
    expect(lang(root)).toBe('javascript')
    const r2 = run('<div class="language-css"><pre><code class="language-py">x</code></pre></div>')
    expect(lang(r2)).toBe('python')
  })

  it('skips an unknown hint and uses the next one', () => {
    const root = run('<pre class="language-klingon"><code class="language-go">x</code></pre>')
    expect(lang(root)).toBe('go')
  })

  it('writes nothing, and clears a feed-supplied value, when no hint resolves', () => {
    expect(lang(run('<pre>x</pre>'))).toBeNull()
    expect(
      lang(run('<pre data-lang="bad value!"><code class="language-nope">x</code></pre>'))
    ).toBeNull()
  })

  it('handles several blocks and leaves inline code alone', () => {
    const root = run(
      '<p><code class="language-js">a</code></p><pre class="language-c++">x</pre><pre class="language-sh">y</pre>'
    )
    expect(lang(root, 0)).toBe('cpp')
    expect(lang(root, 1)).toBe('bash')
    expect(root.querySelector('p code')?.hasAttribute('data-lang')).toBe(false)
  })
})
