// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAiPrefs, readSavedAiPrefs, repairAiPrefs } from './prefs'

const off = { enabled: false, provider: null, models: {}, outputLanguage: 'interface' }

function userData(settings?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'raven-ai-prefs-'))
  if (settings !== undefined) {
    mkdirSync(join(dir, 'raven'))
    writeFileSync(join(dir, 'raven', 'settings.json'), settings)
  }
  return dir
}

describe('repairAiPrefs', () => {
  it('repairs each field on its own', () => {
    expect(
      repairAiPrefs({
        enabled: true,
        provider: 'nope',
        models: { openai: 'gpt-x', evil: 'x' },
        outputLanguage: 'article'
      })
    ).toEqual({
      enabled: true,
      provider: null,
      models: { openai: 'gpt-x' },
      outputLanguage: 'article'
    })
  })
})

describe('parseAiPrefs', () => {
  it('refuses anything that is not an object', () => {
    for (const bad of [null, undefined, 'x', 3, ['a']]) {
      expect(() => parseAiPrefs(bad)).toThrow('Invalid AI settings')
    }
  })

  it('repairs an object and rebuilds it from known fields', () => {
    const parsed = parseAiPrefs({
      enabled: true,
      provider: 'gemini',
      extra: 'x',
      models: { gemini: 'g' }
    })
    expect(parsed).toEqual({
      enabled: true,
      provider: 'gemini',
      models: { gemini: 'g' },
      outputLanguage: 'interface'
    })
    expect('extra' in parsed).toBe(false)
  })
})

describe('readSavedAiPrefs', () => {
  it('reads the saved preferences', () => {
    const dir = userData(
      JSON.stringify({ ai: { enabled: true, provider: 'openai', models: { openai: 'm' } } })
    )
    expect(readSavedAiPrefs(dir)).toEqual({
      enabled: true,
      provider: 'openai',
      models: { openai: 'm' },
      outputLanguage: 'interface'
    })
  })

  it('falls back to AI off with no file, bad JSON, or no ai section', () => {
    expect(readSavedAiPrefs(userData())).toEqual(off)
    expect(readSavedAiPrefs(userData('{not json'))).toEqual(off)
    expect(readSavedAiPrefs(userData('{"theme":"dark"}'))).toEqual(off)
    expect(readSavedAiPrefs(userData('null'))).toEqual(off)
  })

  it('repairs a damaged ai section instead of trusting it', () => {
    expect(readSavedAiPrefs(userData('{"ai":{"enabled":"yes","provider":42}}'))).toEqual(off)
  })
})
