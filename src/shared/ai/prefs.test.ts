import { describe, expect, it } from 'vitest'
import { repairAiPrefs } from './prefs'

describe('repairAiPrefs', () => {
  it('gives the defaults for anything that is not an object', () => {
    const defaults = { enabled: false, provider: null, models: {}, outputLanguage: 'interface' }
    for (const bad of [undefined, null, 'x', 5, []]) expect(repairAiPrefs(bad)).toEqual(defaults)
  })

  it('keeps good values', () => {
    const good = {
      enabled: true,
      provider: 'gemini',
      models: { gemini: 'g-1', openai: 'o-1' },
      outputLanguage: 'article'
    }
    expect(repairAiPrefs(good)).toEqual(good)
  })

  it('resets an unknown provider to null', () => {
    expect(repairAiPrefs({ provider: 'cohere' }).provider).toBeNull()
    expect(repairAiPrefs({ provider: 3 }).provider).toBeNull()
  })

  it('drops non-string, empty and over-long model ids, and keys that are not providers', () => {
    const repaired = repairAiPrefs({
      models: {
        anthropic: 7,
        gemini: 'x'.repeat(201),
        openai: '',
        openrouter: 'x'.repeat(200),
        cohere: 'c-1',
        __proto__: 'p'
      }
    })
    expect(repaired.models).toEqual({ openrouter: 'x'.repeat(200) })
  })

  it('repairs enabled and outputLanguage', () => {
    const repaired = repairAiPrefs({ enabled: 'yes', outputLanguage: 'klingon' })
    expect(repaired.enabled).toBe(false)
    expect(repaired.outputLanguage).toBe('interface')
  })

  it('treats a models list that is not an object as empty', () => {
    expect(repairAiPrefs({ models: ['a'] }).models).toEqual({})
    expect(repairAiPrefs({ models: 'a' }).models).toEqual({})
  })
})
