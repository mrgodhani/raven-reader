import hljs from 'highlight.js/lib/core'
import {
  GUESS_LANGUAGES,
  LANGUAGE_NAMES,
  colourCodeBlocks,
  decorateCodeBlocks,
  languageDisplayName
} from './highlight'

const LABELS = { copy: 'Copy code' }
const RAVEN_CLASSES = new Set(['code-block', 'code-strip', 'code-lang', 'code-copy'])

function fixtures(glob: Record<string, string>): [string, string][] {
  return Object.entries(glob).map(([path, text]) => [path.replace(/^.*\/|\.txt$/g, ''), text])
}
const GUESS = fixtures(
  import.meta.glob<string>('./__fixtures__/code/guess/*.txt', {
    query: '?raw',
    import: 'default',
    eager: true
  })
)
const PLAIN = fixtures(
  import.meta.glob<string>('./__fixtures__/code/plain/*.txt', {
    query: '?raw',
    import: 'default',
    eager: true
  })
)
// Every grammar highlight.js ships, by file. Only the keys are used: nothing is loaded.
const GRAMMAR_FILES = Object.keys(
  import.meta.glob('../../../../node_modules/highlight.js/es/languages/*.js')
)
  .filter((path) => !path.endsWith('.js.js'))
  .map((path) => path.replace(/^.*\/|\.js$/g, ''))

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Renders HTML the way the reading pane does: sanitised string → decorate → into the DOM. */
function render(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = decorateCodeBlocks(html, LABELS)
  return root
}

function block(text: string, lang?: string): string {
  return `<pre${lang ? ` data-lang="${lang}"` : ''}><code>${escapeHtml(text)}</code></pre>`
}

function labelOf(root: HTMLElement, index = 0): string {
  return root.querySelectorAll('.code-lang')[index].textContent ?? ''
}

function tokensIn(root: HTMLElement, index = 0): number {
  return root.querySelectorAll('.code-block')[index].querySelectorAll('pre code span').length
}

function codeText(root: HTMLElement, index = 0): string {
  return root.querySelectorAll('.code-block pre')[index].textContent ?? ''
}

function expectOnlyKnownClasses(root: HTMLElement): void {
  for (const el of Array.from(root.querySelectorAll('[class]'))) {
    for (const cls of Array.from(el.classList)) {
      expect(RAVEN_CLASSES.has(cls) || /^hljs-[\w-]+$/.test(cls), cls).toBe(true)
    }
  }
}

describe('decorateCodeBlocks', () => {
  it('wraps a pre in the block markup, with a label, a Copy button and a focusable pre', () => {
    const root = render('<p>Before</p><pre data-lang="typescript"><code>let a = 1</code></pre>')
    const wrapper = root.querySelector('.code-block')!
    expect(wrapper.tagName).toBe('DIV')
    expect(wrapper.getAttribute('dir')).toBe('ltr')
    const strip = wrapper.firstElementChild!
    expect(strip.className).toBe('code-strip')
    expect(strip.querySelector('.code-lang')!.tagName).toBe('SPAN')
    expect(labelOf(root)).toBe('TypeScript')
    const button = strip.querySelector('button')!
    expect(button.className).toBe('code-copy')
    expect(button.getAttribute('type')).toBe('button')
    expect(button.hasAttribute('data-copy')).toBe(true)
    expect(button.getAttribute('aria-label')).toBe('Copy code')
    expect(button.textContent).toBe('')
    expect(button.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    const pre = wrapper.lastElementChild!
    expect(pre.tagName).toBe('PRE')
    expect(pre.hasAttribute('tabindex')).toBe(false)
    expect(pre.getAttribute('data-lang')).toBe('typescript')
    expect(pre.innerHTML).toBe('<code>let a = 1</code>')
    expect(root.firstElementChild!.outerHTML).toBe('<p>Before</p>')
  })

  it('wraps every pre, and gives a bare pre a code element', () => {
    const root = render('<pre>one</pre><p>x</p><pre><code>two</code></pre>')
    expect(root.querySelectorAll('.code-block')).toHaveLength(2)
    expect(codeText(root, 0)).toBe('one')
    expect(root.querySelectorAll('.code-block pre > code')).toHaveLength(2)
  })

  it('uses highlight.js display names', () => {
    const root = render(block('x', 'cpp') + block('x', 'python') + block('x', 'haskell'))
    expect([labelOf(root, 0), labelOf(root, 1), labelOf(root, 2)]).toEqual([
      'C++',
      'Python',
      'Haskell'
    ])
  })

  it('leaves the label blank, and drops the hint, for an unknown, malformed or plain-text one', () => {
    const root = render(
      block('a', 'klingon') + block('b', 'Java Script') + block('c') + block('d', 'plaintext')
    )
    for (let i = 0; i < 4; i++) expect(labelOf(root, i)).toBe('')
    const pres = root.querySelectorAll('pre')
    expect(pres[0].hasAttribute('data-lang')).toBe(false)
    expect(pres[1].hasAttribute('data-lang')).toBe(false)
    expect(pres[2].hasAttribute('data-lang')).toBe(false)
  })

  it('never touches inline code, and returns HTML without a pre unchanged', () => {
    const html = '<p dir="auto">Run <code>npm test</code> first.</p>'
    expect(decorateCodeBlocks(html, LABELS)).toBe(html)
    const root = render(html + block('x = 1'))
    expect(root.querySelector('p')!.outerHTML).toBe(html)
  })

  it('builds the block from text only: a hostile pre comes out inert', () => {
    const hostile =
      '<pre data-lang="javascript" onclick="alert(1)" class="x"><code class="language-js" onmouseover="alert(2)">' +
      'if (a &lt; b) {<img src="x" onerror="alert(3)"><script>alert(4)</script><a href="javascript:alert(5)">go</a>' +
      '<b style="color:red">bold</b>}</code></pre>'
    const root = render(hostile)
    const pre = root.querySelector('pre')!
    expect(pre.querySelectorAll('*')).toHaveLength(1) // the code element only
    expect(pre.querySelector('code')!.attributes).toHaveLength(0)
    expect(Array.from(pre.attributes, (a) => a.name).sort()).toEqual(['data-lang'])
    expect(root.querySelectorAll('img, script, a, b, [onclick], [onerror], [style]')).toHaveLength(
      0
    )
    expect(codeText(root)).toBe('if (a < b) {alert(4)gobold}')
    expectOnlyKnownClasses(root)
  })

  it('keeps line breaks written as br, and flattens a pre inside a pre', () => {
    const root = render('<pre>one<br>two<br/>three<pre>four</pre></pre>')
    expect(root.querySelectorAll('pre')).toHaveLength(1)
    expect(codeText(root)).toBe('one\ntwo\nthreefour')
  })

  it('drops a line-number gutter laid out as its own table cell', () => {
    const root = render(
      '<table><tbody><tr><td><pre>1\n2\n3</pre></td><td><pre>a\nb\nc</pre></td></tr></tbody></table>'
    )
    expect(root.querySelectorAll('.code-block')).toHaveLength(1)
    expect(codeText(root)).toBe('a\nb\nc')
  })

  it('keeps a lone pre of numbers, which is content rather than a gutter', () => {
    const root = render('<pre>1\n2\n3</pre>')
    expect(codeText(root)).toBe('1\n2\n3')
  })
})

describe('language table', () => {
  it('lists every highlight.js grammar under its own display name', async () => {
    expect(GRAMMAR_FILES.length).toBeGreaterThan(180)
    expect(Object.keys(LANGUAGE_NAMES).sort()).toEqual([...GRAMMAR_FILES].sort())
    const unnamed = new Set(['php', 'python-repl', 'dsconfig']) // grammars that carry no name
    for (const name of Object.keys(LANGUAGE_NAMES)) {
      const mod = (await import(
        `../../../../node_modules/highlight.js/es/languages/${name}.js`
      )) as {
        default: (h: typeof hljs) => { name?: string }
      }
      const own = mod.default(hljs).name
      if (unnamed.has(name)) expect(own).toBeUndefined()
      else expect(LANGUAGE_NAMES[name], name).toBe(own)
    }
  })

  it('guesses only among the common set', async () => {
    const before = new Set(hljs.listLanguages())
    const common = ((await import('highlight.js/lib/common')) as { default: typeof hljs }).default
    const listed = new Set(common.listLanguages())
    // It registers its grammars on the instance Raven uses, which would then skip its own loading.
    for (const name of listed) if (!before.has(name)) hljs.unregisterLanguage(name)
    for (const name of GUESS_LANGUAGES) expect(listed.has(name), name).toBe(true)
  })
})

describe('colourCodeBlocks', () => {
  it('colours a labelled block without changing its text', async () => {
    const text = 'const answer: number = 42 // the answer\nexport default answer\n'
    const root = render(block(text, 'typescript'))
    await colourCodeBlocks(root)
    expect(root.querySelector('.hljs-keyword')).not.toBeNull()
    expect(root.querySelector('.hljs-comment')!.textContent).toBe('// the answer')
    expect(codeText(root)).toBe(text)
    expect(labelOf(root)).toBe('TypeScript')
    expectOnlyKnownClasses(root)
  })

  it('loads a grammar only when a block needs it', async () => {
    expect(hljs.getLanguage('ocaml')).toBeUndefined()
    const root = render(block('let rec fact n = if n = 0 then 1 else n * fact (n - 1)', 'ocaml'))
    await colourCodeBlocks(root)
    expect(hljs.getLanguage('ocaml')).toBeDefined()
    expect(tokensIn(root)).toBeGreaterThan(0)
  })

  it.each(GUESS)('guesses and labels an unlabelled %s block', async (language, text) => {
    const root = render(block(text))
    await colourCodeBlocks(root)
    expect(labelOf(root)).toBe(languageDisplayName(language))
    expect(tokensIn(root)).toBeGreaterThan(0)
    expect(codeText(root)).toBe(text)
    expectOnlyKnownClasses(root)
  })

  it.each(PLAIN)('leaves %s plain and unlabelled', async (_name, text) => {
    const root = render(block(text))
    await colourCodeBlocks(root)
    expect(labelOf(root)).toBe('')
    expect(tokensIn(root)).toBe(0)
    expect(codeText(root)).toBe(text)
  })

  it('gives no weight to numbers, calls and properties when it guesses', async () => {
    await colourCodeBlocks(render(block('load the guessing set')))
    const relevance = (language: string, text: string): number =>
      hljs.highlight(text, { language }).relevance
    for (const language of ['css', 'scss', 'less', 'kotlin']) {
      expect(relevance(language, '09:30 4 10 22 57'), language).toBe(0)
    }
    for (const language of ['swift', 'python']) {
      expect(relevance(language, 'a.b.c\nd.e(f)'), language).toBe(0)
    }
    expect(relevance('cpp', 'd(f)\ng(h)')).toBe(0)
  })

  it.each([
    ['CSS', 'body { margin: 0; }\n.nav { display: flex; gap: 8px; }\n.nav a { color: #333; }\n'],
    [
      'Less',
      '@pad: 12px;\n.card {\n  .rounded(8px);\n  padding: @pad;\n  &:hover { top: 0; }\n}\n'
    ],
    [
      'SCSS',
      '$brand: #1a73e8;\n@mixin rounded($r: 4px) { border-radius: $r; }\n.card {\n  @include rounded(8px);\n  padding: 12px;\n  color: darken($brand, 10%);\n  &:hover { background: rgba($brand, 0.2); }\n  .title { font-size: 16px; margin: 0 auto; }\n}\n'
    ]
  ])('tells %s from the other stylesheet languages', async (name, text) => {
    const root = render(block(text))
    await colourCodeBlocks(root)
    expect(labelOf(root)).toBe(name)
  })

  it('leaves a block over 2,000 lines plain, keeping its label', async () => {
    const text = Array.from({ length: 2001 }, (_, i) => `let x${i} = ${i}`).join('\n')
    const root = render(block(text, 'javascript') + block(text))
    await colourCodeBlocks(root)
    expect(tokensIn(root, 0)).toBe(0)
    expect(labelOf(root, 0)).toBe('JavaScript')
    expect(tokensIn(root, 1)).toBe(0)
    expect(labelOf(root, 1)).toBe('')
    expect(codeText(root, 0)).toBe(text)
  })

  it('leaves a block over 100,000 characters plain', async () => {
    const text = `const s = "${'a'.repeat(100_000)}"`
    const root = render(block(text, 'javascript'))
    await colourCodeBlocks(root)
    expect(tokensIn(root)).toBe(0)
    expect(labelOf(root)).toBe('JavaScript')
  })

  it('keeps hostile text inert after colouring', async () => {
    const text = "\"><img src=x onerror=alert(1)><script>alert(2)</script>\n<!-- x --> &amp; 'q'"
    const root = render(block(text, 'xml') + block(text, 'javascript') + block(text))
    await colourCodeBlocks(root)
    expect(root.querySelectorAll('img, script, [onerror]')).toHaveLength(0)
    for (let i = 0; i < 3; i++) expect(codeText(root, i)).toBe(text)
    for (const el of Array.from(root.querySelectorAll('pre code *')))
      expect(el.tagName).toBe('SPAN')
    expectOnlyKnownClasses(root)
  })

  it('caches by code text, so a re-render is coloured without highlighting again', async () => {
    const text = 'fn cached() -> u32 { 7 }'
    await colourCodeBlocks(render(block(text, 'rust')))
    const spy = vi.spyOn(hljs, 'highlight')
    const again = render(block(text, 'rust'))
    await colourCodeBlocks(again)
    expect(spy).not.toHaveBeenCalled()
    expect(tokensIn(again)).toBeGreaterThan(0)
  })

  it('caches a guess, including a rejected one', async () => {
    const [, python] = GUESS.find(([name]) => name === 'python')!
    const [, prose] = PLAIN[0]
    const cachedPython = python + '\n# cached'
    await colourCodeBlocks(render(block(cachedPython) + block(prose + ' cached')))
    const spy = vi.spyOn(hljs, 'highlight')
    const again = render(block(cachedPython) + block(prose + ' cached'))
    await colourCodeBlocks(again)
    expect(spy).not.toHaveBeenCalled()
    expect(labelOf(again, 0)).toBe('Python')
    expect(labelOf(again, 1)).toBe('')
  })

  it('does nothing once aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const root = render(block('fn aborted() {}', 'rust'))
    await colourCodeBlocks(root, controller.signal)
    expect(tokensIn(root)).toBe(0)
  })

  it('stops part-way when aborted', async () => {
    const controller = new AbortController()
    const root = render(
      block('fn first_abort() {}', 'rust') +
        block('fn second_abort() {}', 'rust') +
        block('fn third_abort() {}', 'rust')
    )
    const real = hljs.highlight.bind(hljs)
    vi.spyOn(hljs, 'highlight').mockImplementation(((code: string, options: never) => {
      controller.abort()
      return real(code, options)
    }) as typeof hljs.highlight)
    await colourCodeBlocks(root, controller.signal)
    expect(tokensIn(root, 0)).toBeGreaterThan(0)
    expect(tokensIn(root, 1)).toBe(0)
    expect(tokensIn(root, 2)).toBe(0)
  })

  it('skips a block that left the page while it waited', async () => {
    const root = render(block('fn detached() {}', 'rust'))
    const pending = colourCodeBlocks(root)
    const pre = root.querySelector('pre')!
    root.innerHTML = ''
    await pending
    expect(pre.querySelectorAll('span')).toHaveLength(0)
  })

  it('never runs one task longer than 50 ms on a 50-block article', async () => {
    // Fifty blocks, half labelled and half left to guess, each with text not seen before.
    const blocks = Array.from({ length: 50 }, (_, i) => {
      const [language, text] = GUESS[i % GUESS.length]
      const fresh = text + ' '.repeat(i + 1)
      return block(fresh, i % 2 === 0 ? language : undefined)
    })
    // Grammars come from separate chunks; fetch them first so loading isn't counted as work.
    await colourCodeBlocks(render(GUESS.map(([language]) => block('x', language)).join('')))
    await colourCodeBlocks(render(block('warm up the guessing set')))

    const root = render(blocks.join(''))
    const tasks: number[] = []
    let taskStart = performance.now()
    const realSetTimeout = globalThis.setTimeout
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: () => void,
      ms?: number
    ): ReturnType<typeof setTimeout> => {
      tasks.push(performance.now() - taskStart)
      return realSetTimeout(() => {
        taskStart = performance.now()
        fn()
      }, ms)
    }) as unknown as typeof setTimeout)
    await colourCodeBlocks(root)
    tasks.push(performance.now() - taskStart)

    expect(tasks.length).toBeGreaterThan(1)
    expect(Math.max(...tasks)).toBeLessThan(50)
    expect(root.querySelectorAll('pre code span').length).toBeGreaterThan(0)
    for (let i = 0; i < 50; i++) expect(labelOf(root, i), `block ${i}`).not.toBe('')
  })
})
