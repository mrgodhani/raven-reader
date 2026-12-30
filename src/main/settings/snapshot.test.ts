// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAIN_SLICES, type MainMirroredKey } from './slices'
import { readSavedSettings } from './snapshot'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'raven-snapshot-'))
  mkdirSync(join(dir, 'raven'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (text: string) => writeFileSync(join(dir, 'raven', 'settings.json'), text)

const defaults = () => ({
  refresh: MAIN_SLICES.refresh.defaults(),
  proxy: MAIN_SLICES.proxy.defaults(),
  updates: MAIN_SLICES.updates.defaults(),
  ai: MAIN_SLICES.ai.defaults(),
  accounts: MAIN_SLICES.accounts.defaults(),
  language: 'system'
})

describe('readSavedSettings', () => {
  it('gives every default and System when there is no file', () => {
    expect(
      readSavedSettings(dir, () => {
        throw Object.assign(new Error('x'), { code: 'ENOENT' })
      })
    ).toEqual(defaults())
  })

  it('gives every default for invalid JSON, a null root and an array root', () => {
    for (const text of ['{ not json', 'null', '[1, 2]', '"text"', '7']) {
      write(text)
      expect(readSavedSettings(dir)).toEqual(defaults())
    }
  })

  it('keeps the other slices when one is damaged', () => {
    write(JSON.stringify({ refresh: 'x', proxy: { mode: 'system' }, language: 'de' }))
    const saved = readSavedSettings(dir)
    expect(saved.refresh).toEqual(MAIN_SLICES.refresh.defaults())
    expect(saved.proxy.mode).toBe('system')
    expect(saved.language).toBe('de')
  })

  it('round-trips a full valid file', () => {
    const full = {
      refresh: { ...MAIN_SLICES.refresh.defaults(), intervalMinutes: 45 },
      proxy: { ...MAIN_SLICES.proxy.defaults(), mode: 'system' },
      updates: { ...MAIN_SLICES.updates.defaults(), autoCheck: false },
      ai: { ...MAIN_SLICES.ai.defaults(), enabled: true },
      accounts: [
        { id: 'a1', service: 'feedbin', serverUrl: 'https://api.feedbin.com', username: 'me' }
      ],
      language: 'fr'
    }
    write(JSON.stringify(full))
    const saved = readSavedSettings(dir)
    for (const key of Object.keys(MAIN_SLICES) as MainMirroredKey[]) {
      expect(saved[key]).toEqual(MAIN_SLICES[key].repair(full[key]))
    }
    expect(saved.language).toBe('fr')
    expect(saved.accounts).toHaveLength(1)
  })

  it('reads and parses the file once, at the settings path', () => {
    const read = vi.fn(() => JSON.stringify({ language: 'ja' }))
    expect(readSavedSettings(dir, read).language).toBe('ja')
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith(join(dir, 'raven', 'settings.json'))
  })

  describe('language', () => {
    const cases: [string, string][] = [
      [JSON.stringify({ language: 'de', theme: 'dark' }), 'de'],
      ['{ not json', 'system'],
      [JSON.stringify({ language: 'tlh' }), 'system'],
      [JSON.stringify({ language: 7 }), 'system'],
      ['null', 'system'],
      [JSON.stringify({ language: 'system' }), 'system'],
      [JSON.stringify({ language: 'ar-XB' }), 'en'],
      [JSON.stringify({ language: 'en-XA' }), 'en']
    ]
    it.each(cases)('%s gives %s', (text, expected) => {
      write(text)
      expect(readSavedSettings(dir).language).toBe(expected)
    })
  })

  // What each startup reader gave before one snapshot replaced them, per file content.
  describe('gives, per slice, what the five per-feature startup readers gave', () => {
    const hostile = JSON.stringify({
      refresh: { intervalMinutes: 0, keepRefreshing: true },
      proxy: { mode: 'manual', host: 'p.example', port: 8080, protocol: 'http' },
      updates: { autoCheck: false },
      ai: { enabled: true, provider: 'claude' },
      accounts: [
        { id: 'ok-1', service: 'feedbin', serverUrl: 'https://evil.example', username: ' me ' },
        { id: 'BAD ID', service: 'feedbin', serverUrl: 'x', username: 'y' }
      ]
    })
    const allDefault = defaults()
    const hostileSaved = {
      ...allDefault,
      proxy: {
        mode: 'manual',
        protocol: 'http',
        host: 'p.example',
        port: 8080,
        username: '',
        hasPassword: false,
        bypass: 'localhost, 127.0.0.1'
      },
      updates: { autoCheck: false },
      ai: {
        enabled: true,
        provider: null,
        models: {},
        outputLanguage: 'interface',
        ollamaAddress: 'http://127.0.0.1:11434',
        narration: { voice: {}, speed: 1 }
      },
      accounts: [
        { id: 'ok-1', service: 'feedbin', serverUrl: 'https://api.feedbin.com', username: 'me' }
      ]
    }
    const contents: [string, string | null, Record<MainMirroredKey, unknown>][] = [
      ['no file', null, allDefault],
      ['invalid JSON', '{ not json', allDefault],
      ['null root', 'null', allDefault],
      ['array root', '[]', allDefault],
      ['hostile values', hostile, hostileSaved],
      [
        'wrong types',
        JSON.stringify({ refresh: 'x', proxy: 5, updates: [], ai: null, accounts: 'no' }),
        allDefault
      ]
    ]
    for (const key of Object.keys(MAIN_SLICES) as MainMirroredKey[]) {
      it.each(contents)(`${key}, %s`, (_name, content, expected) => {
        if (content !== null) write(content)
        expect(readSavedSettings(dir)[key]).toEqual(expected[key])
      })
    }
  })

  describe('refresh', () => {
    it('reads the saved schedule', () => {
      write(
        JSON.stringify({
          refresh: { mode: 'manual', intervalMinutes: 120, cron: '0 9 * * *', keepRunning: false }
        })
      )
      expect(readSavedSettings(dir).refresh).toEqual({
        mode: 'manual',
        intervalMinutes: 120,
        cron: '0 9 * * *',
        keepRunning: false
      })
    })
    it('uses the defaults for a missing, damaged or incomplete file', () => {
      const D = MAIN_SLICES.refresh.defaults()
      expect(readSavedSettings(dir).refresh).toEqual(D)
      write('{not json')
      expect(readSavedSettings(dir).refresh).toEqual(D)
      write('{}')
      expect(readSavedSettings(dir).refresh).toEqual(D)
      write('{"refresh":{"mode":"manual"}}')
      expect(readSavedSettings(dir).refresh.mode).toBe('manual')
    })
  })

  describe('updates', () => {
    it('reads the saved choice', () => {
      write('{"updates":{"autoCheck":false}}')
      expect(readSavedSettings(dir).updates).toEqual({ autoCheck: false })
    })
    it('checks automatically when nothing is saved, or the file is damaged', () => {
      expect(readSavedSettings(dir).updates).toEqual({ autoCheck: true })
      write('{not json')
      expect(readSavedSettings(dir).updates).toEqual({ autoCheck: true })
      write('{"updates":"off"}')
      expect(readSavedSettings(dir).updates).toEqual({ autoCheck: true })
    })
  })

  describe('ai', () => {
    const off = {
      enabled: false,
      provider: null,
      models: {},
      outputLanguage: 'interface',
      ollamaAddress: 'http://127.0.0.1:11434',
      narration: { voice: {}, speed: 1 }
    }
    it('reads the saved preferences', () => {
      write(JSON.stringify({ ai: { enabled: true, provider: 'openai', models: { openai: 'm' } } }))
      expect(readSavedSettings(dir).ai).toEqual({
        enabled: true,
        provider: 'openai',
        models: { openai: 'm' },
        outputLanguage: 'interface',
        ollamaAddress: 'http://127.0.0.1:11434',
        narration: { voice: {}, speed: 1 }
      })
    })
    it('falls back to AI off with no file, bad JSON, or no ai section', () => {
      expect(readSavedSettings(dir).ai).toEqual(off)
      for (const text of ['{not json', '{"theme":"dark"}', 'null']) {
        write(text)
        expect(readSavedSettings(dir).ai).toEqual(off)
      }
    })
    it('repairs a damaged ai section instead of trusting it', () => {
      write('{"ai":{"enabled":"yes","provider":42}}')
      expect(readSavedSettings(dir).ai).toEqual(off)
    })
  })

  describe('proxy', () => {
    it('reads the saved proxy, repaired', () => {
      write(JSON.stringify({ proxy: { mode: 'manual', host: 'p.example', port: 3128, bypass: 5 } }))
      expect(readSavedSettings(dir).proxy).toMatchObject({
        mode: 'manual',
        host: 'p.example',
        port: 3128,
        bypass: 'localhost, 127.0.0.1'
      })
    })
    it('means No proxy without a file or with a damaged one', () => {
      expect(readSavedSettings(dir).proxy.mode).toBe('none')
      write('{nope')
      expect(readSavedSettings(dir).proxy.mode).toBe('none')
    })
  })

  describe('accounts', () => {
    const feedbin = {
      id: 'feedbin-m1x2',
      service: 'feedbin',
      serverUrl: 'https://api.feedbin.com',
      username: 'a@b.c'
    }
    const miniflux = {
      id: 'miniflux-1',
      service: 'miniflux',
      serverUrl: 'https://m.example.com',
      username: 'me'
    }
    it('reads the saved accounts', () => {
      write(JSON.stringify({ accounts: [feedbin, miniflux], refresh: {} }))
      expect(readSavedSettings(dir).accounts.map((a) => a.id)).toEqual([
        'feedbin-m1x2',
        'miniflux-1'
      ])
    })
    it('has no accounts for a missing, damaged or incomplete file', () => {
      expect(readSavedSettings(dir).accounts).toEqual([])
      for (const text of ['{not json', 'null', '{}', '{"accounts":"x"}']) {
        write(text)
        expect(readSavedSettings(dir).accounts).toEqual([])
      }
    })
    it('keeps the good rows of a partly damaged list', () => {
      write(JSON.stringify({ accounts: [{ id: 5 }, miniflux] }))
      expect(readSavedSettings(dir).accounts.map((a) => a.id)).toEqual(['miniflux-1'])
    })
  })
})
