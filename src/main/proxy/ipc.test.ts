// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createProxyHandlers } from './ipc'
import { registerCapability } from '../bridge/register'
import { BRIDGE } from '../../shared/bridge/capabilities'
import { createSettingsMirror } from '../settings/mirror'
import { readSavedSettings } from '../settings/snapshot'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The handlers wired as index.ts wires them: through a real mirror started from a settings.json,
// with a `proxy` listener standing in for applying the proxy.
function bridge(settings: object = {}) {
  const d = mkdtempSync(join(tmpdir(), 'raven-proxy-bridge-'))
  mkdirSync(join(d, 'raven'))
  writeFileSync(join(d, 'raven', 'settings.json'), JSON.stringify(settings))
  const mirror = createSettingsMirror(readSavedSettings(d))
  const apply = vi.fn()
  mirror.subscribe('proxy', apply)
  const handlers = createProxyHandlers((value) => mirror.set('proxy', value))
  return { mirror, apply, handlers }
}

describe('proxy bridge', () => {
  it('rebuilds what the renderer sends from known fields', () => {
    const { mirror, apply, handlers } = bridge()
    handlers.setPrefs({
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
    const rebuilt = {
      mode: 'manual',
      protocol: 'socks5',
      host: 'p.example',
      port: 1080,
      username: 'me',
      hasPassword: true,
      bypass: 'a.example'
    }
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply.mock.calls[0][0]).toStrictEqual(rebuilt)
    expect(mirror.get('proxy')).toStrictEqual(rebuilt)
  })

  it('repairs a hostile value and refuses a non-object', () => {
    const { mirror, apply, handlers } = bridge({
      proxy: { mode: 'manual', protocol: 'http', host: 'saved.example', port: 3128 }
    })
    handlers.setPrefs({ mode: 'x', port: '80', host: 5 })
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply.mock.calls[0][0].mode).toBe('none')
    expect(mirror.get('proxy').mode).toBe('none')

    const fresh = bridge({
      proxy: { mode: 'manual', protocol: 'http', host: 'saved.example', port: 3128 }
    })
    const before = fresh.mirror.get('proxy')
    for (const bad of [null, 'x', 4, [1]]) {
      expect(() => fresh.handlers.setPrefs(bad)).toThrow('Invalid proxy settings')
    }
    expect(fresh.apply).not.toHaveBeenCalled()
    expect(fresh.mirror.get('proxy')).toBe(before)
    expect(fresh.mirror.get('proxy')).toMatchObject({ mode: 'manual', host: 'saved.example' })
  })

  it('registers one handler', () => {
    const handle = vi.fn()
    registerCapability({ handle }, BRIDGE.proxy, { setPrefs: vi.fn() })
    expect(handle.mock.calls.map((c) => c[0])).toEqual(['proxy:setPrefs'])
  })

  // Characterisation (spec-bridge-capabilities, rows 6 and 7): the call as it is today.
  it('hands setPrefs the value untouched, and lets a refusal reach the caller', () => {
    const set = vi.fn()
    const value = { mode: 'none' }
    createProxyHandlers(set).setPrefs(value)
    expect(set).toHaveBeenCalledWith(value)
    const refuse = createProxyHandlers(() => {
      throw new Error('Invalid proxy settings')
    })
    expect(() => refuse.setPrefs(1)).toThrow('Invalid proxy settings')
  })

  it('passes the registered call’s value to the handler and its refusal to the caller', () => {
    const handle = vi.fn()
    const setPrefs = vi.fn(() => {
      throw new Error('refused')
    })
    registerCapability({ handle }, BRIDGE.proxy, { setPrefs })
    const fn = handle.mock.calls[0][1] as (e: unknown, v: unknown) => unknown
    const value = { mode: 'none' }
    expect(() => fn({}, value)).toThrow('refused')
    expect(setPrefs).toHaveBeenCalledWith(value)
  })
})
