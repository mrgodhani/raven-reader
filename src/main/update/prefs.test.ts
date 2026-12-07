// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseUpdatePrefs, readSavedUpdatePrefs } from './prefs'

const userData = (settings?: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'raven-update-prefs-'))
  if (settings !== undefined) {
    mkdirSync(join(dir, 'raven'))
    writeFileSync(join(dir, 'raven', 'settings.json'), settings)
  }
  return dir
}

describe('readSavedUpdatePrefs', () => {
  it('reads the saved choice', () => {
    expect(readSavedUpdatePrefs(userData('{"updates":{"autoCheck":false}}'))).toEqual({
      autoCheck: false
    })
  })

  it('checks automatically when nothing is saved, or the file is damaged', () => {
    expect(readSavedUpdatePrefs(userData())).toEqual({ autoCheck: true })
    expect(readSavedUpdatePrefs(userData('{not json'))).toEqual({ autoCheck: true })
    expect(readSavedUpdatePrefs(userData('{"updates":"off"}'))).toEqual({ autoCheck: true })
  })
})

describe('parseUpdatePrefs', () => {
  it('repairs what the renderer sends', () => {
    expect(parseUpdatePrefs({ autoCheck: false, extra: 1 })).toEqual({ autoCheck: false })
    expect(parseUpdatePrefs({ autoCheck: 'no' })).toEqual({ autoCheck: true })
  })

  it('refuses anything that is not an object', () => {
    for (const bad of [null, 'off', 1, [], undefined]) {
      expect(() => parseUpdatePrefs(bad)).toThrow()
    }
  })
})
