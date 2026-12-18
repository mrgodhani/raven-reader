// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Vitest runs CSS imports through its own pipeline, so read the source text directly.
const css = readFileSync(join(process.cwd(), 'src/renderer/src/assets/main.css'), 'utf8')

function reducedMotionBlock(): string {
  const start = css.indexOf('@media (prefers-reduced-motion: reduce) {')
  if (start < 0) throw new Error('no reduced-motion block')
  return css.slice(start, css.indexOf('\n}\n', start) + 3)
}

describe('reduced motion', () => {
  it('still cuts transitions and decorative animations to 0.01ms', () => {
    const block = reducedMotionBlock()
    expect(block).toMatch(/transition-duration:\s*0\.01ms\s*!important/)
    expect(block).toMatch(/animation-duration:\s*0\.01ms\s*!important/)
  })

  it('keeps the busy spinner turning at its normal speed', () => {
    // An infinite spin squeezed to 0.01ms strobes instead of reading as "working", and the
    // spinner is the only loading signal the toolbar, the sidebar and the add dialog have.
    const block = reducedMotionBlock()
    expect(block).toMatch(/\.animate-spin\s*{[^}]*animation-duration:\s*1s\s*!important/)
  })
})
