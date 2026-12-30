// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MIRRORED_SLICES, type MirroredKey } from './settingsMirror'

const { refresh, proxy, updates, ai } = MIRRORED_SLICES

const valid: Record<MirroredKey, unknown> = {
  refresh: { mode: 'cron', intervalMinutes: 60, cron: '0 8 * * 1-5', keepRunning: false },
  proxy: {
    mode: 'manual',
    protocol: 'socks5',
    host: 'p.example',
    port: 1080,
    username: 'me',
    hasPassword: true,
    bypass: 'a.example'
  },
  updates: { autoCheck: false },
  ai: {
    enabled: true,
    provider: 'openai',
    models: { openai: 'm' },
    outputLanguage: 'article',
    ollamaAddress: 'http://127.0.0.1:11434',
    narration: { voice: { gemini: 'Puck' }, speed: 1.5 }
  }
}
const messages: Record<MirroredKey, string> = {
  refresh: 'Invalid refresh settings',
  proxy: 'Invalid proxy settings',
  updates: 'Invalid update settings',
  ai: 'Invalid AI settings'
}
const keys = Object.keys(MIRRORED_SLICES) as MirroredKey[]

describe.each(keys)('%s slice', (key) => {
  const slice = MIRRORED_SLICES[key] as {
    key: string
    defaults(): unknown
    repair(v: unknown): unknown
    parse(v: unknown): unknown
  }
  it('knows its key', () => expect(slice.key).toBe(key))
  it('repairs nothing to the defaults', () => {
    expect(slice.repair(undefined)).toEqual(slice.defaults())
  })
  it('returns a fresh default each time', () => {
    const a = slice.defaults()
    expect(a).not.toBe(slice.defaults())
    expect(a).toEqual(slice.defaults())
  })
  it('keeps a fully valid value', () => {
    expect(slice.repair(valid[key])).toEqual(valid[key])
  })
  it('refuses null, undefined, text, numbers and arrays with its message', () => {
    for (const bad of [null, undefined, 'x', 42, []]) {
      expect(() => slice.parse(bad)).toThrow(new Error(messages[key]))
    }
  })
  it('parses an object the way repair does', () => {
    expect(slice.parse(valid[key])).toEqual(slice.repair(valid[key]))
  })
})

describe('literal defaults', () => {
  it('are exactly what the code had before the mirror', () => {
    expect(refresh.defaults()).toStrictEqual({
      mode: 'interval',
      intervalMinutes: 30,
      cron: '0 7 * * *',
      keepRunning: true
    })
    expect(proxy.defaults()).toStrictEqual({
      mode: 'none',
      protocol: 'http',
      host: '',
      port: null,
      username: '',
      hasPassword: false,
      bypass: 'localhost, 127.0.0.1'
    })
    expect(updates.defaults()).toStrictEqual({ autoCheck: true })
    expect(ai.defaults()).toStrictEqual({
      enabled: false,
      provider: null,
      models: {},
      outputLanguage: 'interface',
      ollamaAddress: 'http://127.0.0.1:11434',
      narration: { voice: {}, speed: 1 }
    })
  })
})

describe('refresh repair', () => {
  const D = refresh.defaults()
  it('repairs one bad field without losing the others', () => {
    expect(
      refresh.repair({
        mode: 'sometimes',
        intervalMinutes: 15,
        cron: '*/5 * * * *',
        keepRunning: false
      })
    ).toEqual({ mode: 'interval', intervalMinutes: 15, cron: '*/5 * * * *', keepRunning: false })
    expect(refresh.repair({ ...D, intervalMinutes: -5 }).intervalMinutes).toBe(30)
    expect(refresh.repair({ ...D, intervalMinutes: 1e9 }).intervalMinutes).toBe(30)
    expect(refresh.repair({ ...D, intervalMinutes: NaN }).intervalMinutes).toBe(30)
    expect(refresh.repair({ ...D, cron: 'x'.repeat(500) }).cron).toBe('0 7 * * *')
    expect(refresh.repair({ ...D, keepRunning: 'yes' }).keepRunning).toBe(true)
  })
  it('turns anything that is not an object into the defaults', () => {
    for (const v of [null, undefined, 5, 'x', []]) expect(refresh.repair(v)).toEqual(D)
  })
  it('accepts an object and repairs it', () => {
    expect(refresh.parse({ mode: 'manual' }).mode).toBe('manual')
  })
})

describe('updates repair', () => {
  it('repairs what the renderer sends', () => {
    expect(updates.parse({ autoCheck: false, extra: 1 })).toEqual({ autoCheck: false })
    expect(updates.parse({ autoCheck: 'no' })).toEqual({ autoCheck: true })
  })
  it('refuses undefined too', () => {
    expect(() => updates.parse(undefined)).toThrow('Invalid update settings')
  })
})

describe('ai repair', () => {
  it('repairs each field on its own', () => {
    expect(
      ai.repair({
        enabled: true,
        provider: 'nope',
        models: { openai: 'gpt-x', evil: 'x' },
        outputLanguage: 'article',
        ollamaAddress: 'http://127.0.0.1:11434',
        narration: { voice: {}, speed: 1 }
      })
    ).toEqual({
      enabled: true,
      provider: null,
      models: { openai: 'gpt-x' },
      outputLanguage: 'article',
      ollamaAddress: 'http://127.0.0.1:11434',
      narration: { voice: {}, speed: 1 }
    })
  })
  it('round-trips narration through JSON, as the settings file and the bridge carry it', () => {
    const prefs = {
      ...ai.defaults(),
      ollamaAddress: 'http://127.0.0.1:11434',
      narration: { voice: { gemini: 'Fenrir' }, speed: 1.25 }
    }
    const wire = JSON.parse(JSON.stringify(prefs))
    expect(ai.parse(wire)).toEqual(prefs)
    expect(ai.repair(ai.repair(wire))).toEqual(prefs)
  })
  it('repairs narration on its own when the rest is fine', () => {
    const parsed = ai.parse({
      ...ai.defaults(),
      ollamaAddress: 'http://127.0.0.1:11434',
      narration: { voice: { gemini: 'Nobody' }, speed: 9 }
    })
    expect(parsed.narration).toEqual({ voice: {}, speed: 1 })
  })
  it('refuses anything that is not an object', () => {
    for (const bad of [null, undefined, 'x', 3, ['a']]) {
      expect(() => ai.parse(bad)).toThrow('Invalid AI settings')
    }
  })
  it('repairs an object and rebuilds it from known fields', () => {
    const parsed = ai.parse({
      enabled: true,
      provider: 'gemini',
      extra: 'x',
      models: { gemini: 'g' }
    })
    expect(parsed).toEqual({
      enabled: true,
      provider: 'gemini',
      models: { gemini: 'g' },
      outputLanguage: 'interface',
      ollamaAddress: 'http://127.0.0.1:11434',
      narration: { voice: {}, speed: 1 }
    })
    expect('extra' in parsed).toBe(false)
  })
  it('repairs a damaged section instead of trusting it', () => {
    expect(ai.repair({ enabled: 'yes', provider: 42 })).toEqual(ai.defaults())
  })
})

describe('proxy repair', () => {
  it('rebuilds what the renderer sends from known fields', () => {
    expect(
      proxy.parse({
        mode: 'manual',
        protocol: 'socks5',
        host: 'p.example',
        port: 1080,
        username: 'me',
        hasPassword: true,
        bypass: 'a.example',
        password: 'must-not-pass',
        __proto__: { evil: true }
      })
    ).toEqual({
      mode: 'manual',
      protocol: 'socks5',
      host: 'p.example',
      port: 1080,
      username: 'me',
      hasPassword: true,
      bypass: 'a.example'
    })
  })
  it('repairs a hostile value and refuses a non-object', () => {
    expect(proxy.parse({ mode: 'x', port: '80', host: 5 }).mode).toBe('none')
    for (const bad of [null, 'x', 4, [1]]) expect(() => proxy.parse(bad)).toThrow()
  })
  it('repairs one bad field and keeps the others', () => {
    expect(
      proxy.repair({ mode: 'manual', host: 'p.example', port: 3128, bypass: 5 })
    ).toMatchObject({
      mode: 'manual',
      host: 'p.example',
      port: 3128,
      bypass: 'localhost, 127.0.0.1'
    })
  })
})
