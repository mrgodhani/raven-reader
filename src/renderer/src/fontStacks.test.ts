// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Native Script Rule: every script's stack lists the macOS face, then the Windows UI face, then
// Noto (Linux). Reads main.css from disk because a `?raw` CSS import is empty under Vitest.
const css = readFileSync(new URL('./assets/main.css', import.meta.url), 'utf8')

/** The font list of `:root:lang(<lang>)`'s --font-sans, as its quoted/bare names in order. */
function stack(lang: string): string[] {
  const block = css.match(new RegExp(`:root:lang\\(${lang}\\)\\s*\\{\\s*--font-sans:([^;]+);`))?.[1]
  if (!block) throw new Error(`no stack for ${lang}`)
  return block
    .split(',')
    .map((name) => name.trim().replace(/^'|'$/g, ''))
    .filter(Boolean)
}

const CASES: { lang: string; mac: string[]; windows: string[]; next: string }[] = [
  {
    lang: 'ja',
    mac: ['Inter Variable', 'Hiragino Sans', 'Hiragino Kaku Gothic ProN'],
    windows: ['Yu Gothic UI', 'Meiryo UI'],
    next: 'Noto Sans CJK JP'
  },
  {
    lang: 'zh-CN',
    mac: ['Inter Variable', 'PingFang SC'],
    windows: ['Microsoft YaHei UI'],
    next: 'Noto Sans CJK SC'
  },
  {
    lang: 'zh-TW',
    mac: ['Inter Variable', 'PingFang TC'],
    windows: ['Microsoft JhengHei UI'],
    next: 'Noto Sans CJK TC'
  },
  {
    lang: 'ar',
    mac: ['Inter Variable', 'SF Arabic', 'Geeza Pro'],
    windows: ['Segoe UI'],
    next: 'Noto Sans Arabic'
  }
]

describe('font stacks by script', () => {
  for (const { lang, mac, windows, next } of CASES) {
    it(`${lang}: macOS faces, then the Windows faces, then Noto`, () => {
      const names = stack(lang)
      expect(names.slice(0, mac.length)).toEqual(mac)
      expect(names.slice(mac.length, mac.length + windows.length)).toEqual(windows)
      expect(names[mac.length + windows.length]).toBe(next)
    })
  }

  it('the code stack lists the Windows monospace faces before the generic family', () => {
    expect(css.replace(/\s+/g, ' ')).toContain(
      "font-family: ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, 'Cascadia Mono', Consolas, monospace;"
    )
  })

  it('the comment above the stacks names Windows', () => {
    const comment = css.match(/\/\*\s*\n \* Typography by script[\s\S]*?\*\//)?.[0] ?? ''
    expect(comment).toMatch(/Windows/)
  })
})
