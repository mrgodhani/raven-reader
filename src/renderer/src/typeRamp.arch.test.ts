// @vitest-environment node
/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// The One-Pixel Step Rule (DESIGN.md): UI type lives on 12, 13, 14 and 15px. 18px is the
// reading size and 20px the page title; both are in the design system's type ramp.
const RAMP = new Set([12, 13, 14, 15, 18, 20])

function vueFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return vueFiles(path)
    return name.endsWith('.vue') ? [path] : []
  })
}

describe('type ramp', () => {
  it('uses only documented pixel sizes in arbitrary text-[…] classes', () => {
    const off: string[] = []
    for (const file of vueFiles(join(process.cwd(), 'src/renderer/src'))) {
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/text-\[([0-9.]+)px\]/g)) {
          if (!RAMP.has(Number(m[1])))
            off.push(`${file.split('src/renderer/src/')[1]}:${i + 1} ${m[0]}`)
        }
      })
    }
    expect(off).toEqual([])
  })
})
