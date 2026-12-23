// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Vitest runs CSS imports through its own pipeline, so read the source text directly.
const css = readFileSync(join(process.cwd(), 'src/renderer/src/assets/main.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

/** The declarations of the first rule whose selector list contains `selector` verbatim. */
function declarations(selector: string): string {
  const rules = css.matchAll(/([^{}]+)\{([^{}]*)\}/g)
  for (const [, selectors, body] of rules) {
    if (selectors.split(',').some((s) => s.trim() === selector)) return body
  }
  throw new Error(`no rule for ${selector}`)
}

const em = (value: string): number => Number(/margin-block:\s*([\d.]+)em/.exec(value)?.[1])
const gap = (selector: string): number => em(declarations(selector))

describe('article body rhythm', () => {
  const heavy = [
    '.article-body figure',
    '.article-body picture',
    '.article-body pre',
    '.article-body .table-scroll',
    '.article-body video',
    '.article-body iframe',
    '.article-body .code-block'
  ]

  it('gives figures, code, tables and embeds more room than a paragraph gets', () => {
    const paragraph = Number(
      /margin-top:\s*([\d.]+)em/.exec(declarations('.article-body > * + *'))?.[1]
    )
    for (const selector of heavy) expect(gap(selector), selector).toBeGreaterThan(paragraph)
  })

  it('applies that room wherever the block sits, not only as a direct child', () => {
    // `.article-body > * + *` misses a figure or a pre wrapped in a div or section.
    for (const selector of heavy) expect(declarations(selector)).toMatch(/margin-block:/)
  })

  it('keeps the first and last block flush with the column', () => {
    expect(declarations('.article-body > :first-child')).toMatch(/margin-top:\s*0/)
    expect(declarations('.article-body > :last-child')).toMatch(/margin-bottom:\s*0/)
  })

  it('does not inherit the browser’s 40px figure indent', () => {
    expect(declarations('.article-body figure')).toMatch(/margin-inline:\s*0/)
  })

  it('sets a standalone image as a block, so it leaves no descender gap', () => {
    expect(declarations('.article-body figure img')).toMatch(/display:\s*block/)
    expect(declarations('.article-body p > img:only-child')).toMatch(/display:\s*block/)
  })

  it('sets a figure caption small and muted, close to its image', () => {
    const caption = declarations('.article-body figcaption')
    expect(caption).toMatch(/color:\s*var\(--muted-foreground\)/)
    expect(caption).toMatch(/margin-top:\s*0\.5em/)
  })

  it('gives a blockquote room inside its rule', () => {
    expect(declarations('.article-body blockquote')).toMatch(/padding-block:\s*0\.25em/)
  })

  it('sets a data table with room in its cells, rules between rows and headers over their text', () => {
    const cell = declarations('.article-body .data-table td')
    expect(cell).toMatch(/padding:\s*[\d.]+em/)
    expect(cell).toMatch(/vertical-align:\s*top/)
    expect(cell).toMatch(/text-align:\s*start/)
    expect(declarations('.article-body .data-table tr + tr > *')).toMatch(
      /border-block-start:\s*1px/
    )
  })

  it('lets a wide table scroll inside the column instead of pushing past it', () => {
    expect(css).toMatch(/\.article-body \.table-scroll\s*\{\s*overflow-x:\s*auto/)
  })
})
