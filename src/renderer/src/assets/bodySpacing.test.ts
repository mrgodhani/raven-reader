// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// The rules as the cascade applies them, on the shapes real bodies come in. `bodyRhythm.test.ts`
// checks the declarations one by one, which says nothing about a paragraph three wrappers deep.
const css = readFileSync(join(process.cwd(), 'src/renderer/src/assets/main.css'), 'utf8')
const rules = (
  css.replace(/\/\*[\s\S]*?\*\//g, '').match(/^\.article-body[^{}]*\{[^{}]*\}/gm) ?? []
).join('\n')

// Tailwind's preflight clears the browser's own margins before these rules apply.
const RESET = '* { margin: 0; }'

/** The top margin, in em of its own font size, of each element marked `data-gap`. */
function gaps(html: string): number[] {
  const style = document.createElement('style')
  style.textContent = `${RESET}\n${rules}`
  const body = document.createElement('div')
  body.className = 'article-body'
  body.innerHTML = html
  document.body.append(style, body)
  return [...body.querySelectorAll('[data-gap]')].map((el) => {
    const { marginTop, fontSize } = getComputedStyle(el)
    return Math.round((parseFloat(marginTop) / parseFloat(fontSize)) * 100) / 100
  })
}

const PARAGRAPH = 1.05

afterEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
})

describe('space between the blocks of an article body', () => {
  it('spaces paragraphs in a plain body', () => {
    expect(gaps('<p>a</p><p data-gap>b</p>')).toEqual([PARAGRAPH])
  })

  it.each([
    ['one wrapper', '<div>', '</div>'],
    ['the wrappers a fetched page arrives in', '<div><div><article>', '</article></div></div>'],
    ['a section', '<section>', '</section>'],
    ['a quotation', '<blockquote>', '</blockquote>']
  ])('spaces them the same inside %s', (_, open, close) => {
    expect(
      gaps(`${open}<p data-gap>a</p><p data-gap>b</p><ul data-gap><li>c</li></ul>${close}`)
    ).toEqual([0, PARAGRAPH, PARAGRAPH])
  })

  it('spaces the paragraphs of a list item, and not a list inside one', () => {
    expect(gaps('<ul><li><p>a</p><p data-gap>b</p></li></ul>')).toEqual([PARAGRAPH])
    expect(gaps('<ul><li><a>a</a><ul data-gap><li>b</li></ul></li></ul>')).toEqual([0])
  })

  it('spaces a wrapper of paragraphs from what comes before it', () => {
    expect(gaps('<div><header><p>a</p></header><div data-gap><p>b</p></div></div>')).toEqual([
      PARAGRAPH
    ])
  })

  it('leaves lines written as one div each together', () => {
    expect(gaps('<div><div>a</div><div data-gap>b</div></div>')).toEqual([0])
  })

  it('leaves headings, list items and code blocks their own space', () => {
    expect(
      gaps(
        '<div><p>a</p><h2 data-gap>b</h2><p data-gap>c</p>' +
          '<ul><li>d</li><li data-gap>e</li></ul>' +
          '<div class="code-block"><div class="code-strip"></div><pre data-gap>f</pre></div></div>'
      )
    ).toEqual([1.8, 0.6, 0.35, 0])
  })
})
