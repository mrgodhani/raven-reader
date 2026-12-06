// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Vitest runs CSS imports through its own pipeline, so read the source text directly.
const css = readFileSync(join(process.cwd(), 'src/renderer/src/assets/main.css'), 'utf8')

function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  if (start < 0) throw new Error(`no ${selector} block`)
  return css.slice(start, css.indexOf('\n}', start))
}

function tokens(selector: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of block(selector).matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    out[m[1]] = m[2].toLowerCase()
  }
  return out
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const DIFF = ['diff-addition', 'diff-deletion']
const NAMES = ['syntax-keyword', 'syntax-string', 'syntax-number', 'syntax-title', 'syntax-comment']

describe.each([
  ['light', ':root'],
  ['midnight', '.dark']
])('syntax tokens, %s', (_theme, selector) => {
  const t = tokens(selector)
  // The code block sits on the Muted ground.
  const ground = t['muted']

  it('defines all five tokens', () => {
    for (const n of NAMES) expect(t[n], n).toMatch(/^#[0-9a-f]{6}$/)
  })

  it.each(NAMES)('%s holds 4.5:1 on the code ground', (n) => {
    expect(contrast(t[n], ground)).toBeGreaterThanOrEqual(4.5)
  })

  it.each(DIFF)('%s holds 4.5:1 on the code ground', (n) => {
    expect(t[n], n).toMatch(/^#[0-9a-f]{6}$/)
    expect(contrast(t[n], ground)).toBeGreaterThanOrEqual(4.5)
  })

  it('no token is the accent or a status colour', () => {
    const reserved = [
      t['primary'],
      t['ring'],
      t['link'],
      t['success'],
      t['warning'],
      t['destructive']
    ]
    for (const n of NAMES) expect(reserved, n).not.toContain(t[n])
  })

  it('the comment token is an ink step', () => {
    expect(t['syntax-comment']).toBe(t['muted-foreground'])
  })
})

describe('hljs mapping', () => {
  it('maps classes onto the tokens', () => {
    expect(css).toMatch(/\.hljs-keyword[^{]*\{[^}]*var\(--syntax-keyword\)/)
    expect(css).toMatch(/\.hljs-string[^{]*\{[^}]*var\(--syntax-string\)/)
    expect(css).toMatch(/\.hljs-comment[^{]*\{[^}]*var\(--syntax-comment\)/)
    expect(css).toMatch(/\.hljs-addition[^{]*\{[^}]*var\(--diff-addition\)/)
    expect(css).toMatch(/\.hljs-deletion[^{]*\{[^}]*var\(--diff-deletion\)/)
  })
})
