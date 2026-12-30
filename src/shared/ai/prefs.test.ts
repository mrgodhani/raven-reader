import { describe, expect, it } from 'vitest'
import { repairAiPrefs } from './prefs'

describe('repairAiPrefs', () => {
  it('gives the defaults for anything that is not an object', () => {
    const defaults = {
      enabled: false,
      provider: null,
      models: {},
      outputLanguage: 'interface',
      ollamaAddress: 'http://127.0.0.1:11434',
      narration: { voice: {}, speed: 1 }
    }
    for (const bad of [undefined, null, 'x', 5, []]) expect(repairAiPrefs(bad)).toEqual(defaults)
  })

  it('takes only an address on this computer, in its stored form', () => {
    const address = (ollamaAddress: unknown): string =>
      repairAiPrefs({ ollamaAddress }).ollamaAddress
    expect(address('localhost:8080')).toBe('http://localhost:8080')
    for (const bad of ['http://192.168.1.5:11434', 'https://ollama.com', '', 5, null, undefined])
      expect(address(bad)).toBe('http://127.0.0.1:11434')
  })

  it('keeps good values', () => {
    const good = {
      enabled: true,
      provider: 'gemini',
      models: { gemini: 'g-1', openai: 'o-1' },
      outputLanguage: 'article',
      ollamaAddress: 'http://127.0.0.1:11434',
      narration: { voice: { gemini: 'Puck' }, speed: 1.25 }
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

  describe('narration', () => {
    const narration = (value: unknown) => repairAiPrefs({ narration: value }).narration
    const def = { voice: {}, speed: 1 }

    it('falls back to the default for anything that is not an object', () => {
      for (const bad of [undefined, null, 'x', 5, true]) expect(narration(bad)).toEqual(def)
      expect(narration([])).toEqual(def)
    })

    it('keeps a voice that is in the provider list and a known speed', () => {
      expect(narration({ voice: { gemini: 'Puck' }, speed: 2 })).toEqual({
        voice: { gemini: 'Puck' },
        speed: 2
      })
    })

    it('drops a voice that is not in that provider list, or is not text', () => {
      expect(narration({ voice: { gemini: 'Nobody' } }).voice).toEqual({})
      expect(narration({ voice: { gemini: 7 } }).voice).toEqual({})
    })

    it('drops voices of providers that cannot speak or are not providers', () => {
      expect(narration({ voice: { openai: 'alloy', cohere: 'x', gemini: 'Kore' } }).voice).toEqual({
        gemini: 'Kore'
      })
    })

    it('treats a voice map that is not an object as empty', () => {
      for (const bad of ['Kore', null, ['Kore'], 3])
        expect(narration({ voice: bad }).voice).toEqual({})
    })

    it('resets an unknown speed to 1', () => {
      for (const bad of [0, 3, 1.1, '1.5', null, NaN])
        expect(narration({ speed: bad }).speed).toBe(1)
      for (const ok of [1, 1.25, 1.5, 2]) expect(narration({ speed: ok }).speed).toBe(ok)
    })

    it('drops unknown extra keys', () => {
      expect(Object.keys(narration({ speed: 1.5, volume: 11, voice: {} }))).toEqual([
        'voice',
        'speed'
      ])
    })

    it('is safe against prototype pollution', () => {
      const hostile = JSON.parse(
        '{"voice":{"__proto__":{"gemini":"Kore"},"constructor":"x"},"speed":1}'
      )
      const repaired = repairAiPrefs({ narration: hostile }).narration
      expect(repaired.voice).toEqual({})
      expect(Object.getPrototypeOf(repaired.voice)).toBe(Object.prototype)
      expect(({} as Record<string, unknown>).gemini).toBeUndefined()
    })

    it('does not share the default between calls', () => {
      const a = repairAiPrefs(undefined)
      a.narration.voice.gemini = 'Kore'
      expect(repairAiPrefs(undefined).narration.voice).toEqual({})
    })
  })
})
