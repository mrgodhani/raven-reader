// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createProxyHandlers, registerProxyIpc } from './ipc'
import { parseProxyPrefs, readSavedProxyPrefs } from './prefs'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('proxy bridge', () => {
  it('rebuilds what the renderer sends from known fields', () => {
    const apply = vi.fn()
    createProxyHandlers(apply).setPrefs({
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
    expect(apply).toHaveBeenCalledWith({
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
    expect(parseProxyPrefs({ mode: 'x', port: '80', host: 5 }).mode).toBe('none')
    for (const bad of [null, 'x', 4, [1]]) expect(() => parseProxyPrefs(bad)).toThrow()
  })

  it('registers one handler', () => {
    const handle = vi.fn()
    registerProxyIpc({ handle } as never, { setPrefs: vi.fn() })
    expect(handle.mock.calls.map((c) => c[0])).toEqual(['proxy:setPrefs'])
  })
})

describe('readSavedProxyPrefs', () => {
  const dir = (settings?: string): string => {
    const d = mkdtempSync(join(tmpdir(), 'raven-proxy-'))
    if (settings !== undefined) {
      mkdirSync(join(d, 'raven'))
      writeFileSync(join(d, 'raven', 'settings.json'), settings)
    }
    return d
  }
  it('reads the saved proxy, repaired', () => {
    const saved = JSON.stringify({
      proxy: { mode: 'manual', host: 'p.example', port: 3128, bypass: 5 }
    })
    expect(readSavedProxyPrefs(dir(saved))).toMatchObject({
      mode: 'manual',
      host: 'p.example',
      port: 3128,
      bypass: 'localhost, 127.0.0.1'
    })
  })
  it('means No proxy without a file or with a damaged one', () => {
    expect(readSavedProxyPrefs(dir()).mode).toBe('none')
    expect(readSavedProxyPrefs(dir('{nope')).mode).toBe('none')
  })
})
