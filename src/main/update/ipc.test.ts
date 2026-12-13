// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { UpdatePhase, UpdateStatus } from '../../shared/update'
import { createUpdateHandlers } from './ipc'
import { registerCapability } from '../bridge/register'
import { BRIDGE } from '../../shared/bridge/capabilities'
import type { UpdateService } from './service'
import { createSettingsMirror } from '../settings/mirror'
import { defaultMainSettings } from '../settings/testing'

// A real mirror stands in for main: a subscriber plays the service's setPrefs.
function wired() {
  const mirror = createSettingsMirror(defaultMainSettings())
  const s = service()
  mirror.subscribe('updates', (next) => s.setPrefs(next))
  const h = createUpdateHandlers(s, vi.fn(), (value) => mirror.set('updates', value))
  return { mirror, s, h }
}

function service(phase: UpdatePhase = { phase: 'idle', lastCheckedAt: null }) {
  const status: UpdateStatus = { ...phase, current: '2.0.0', mode: 'auto', kind: 'mac' }
  return {
    start: vi.fn(),
    check: vi.fn(async () => {}),
    install: vi.fn(),
    setPrefs: vi.fn(),
    resume: vi.fn(),
    status: vi.fn(() => status),
    stop: vi.fn()
  } satisfies UpdateService
}

describe('update handlers', () => {
  it('passes status, check and install through', async () => {
    const s = service()
    const h = createUpdateHandlers(s, vi.fn(), vi.fn())
    expect(h.status()).toMatchObject({ phase: 'idle', current: '2.0.0' })
    await h.check()
    h.install()
    expect(s.check).toHaveBeenCalled()
    expect(s.install).toHaveBeenCalled()
  })

  it('repairs the prefs before they reach the service', () => {
    const { s, h, mirror } = wired()
    h.setPrefs({ autoCheck: 'no', channel: 'beta' })
    expect(s.setPrefs).toHaveBeenCalledWith({ autoCheck: true })
    expect(mirror.get('updates')).toEqual({ autoCheck: true })
  })

  it('refuses prefs that are not an object', () => {
    const { s, h, mirror } = wired()
    const before = mirror.get('updates')
    expect(() => h.setPrefs('off')).toThrow('Invalid update settings')
    expect(s.setPrefs).not.toHaveBeenCalled()
    expect(mirror.get('updates')).toBe(before)
  })

  it('opens the release page of the version on offer', async () => {
    for (const phase of [
      { phase: 'available', version: '2.1.0' },
      { phase: 'ready', version: '2.1.0' },
      { phase: 'downloading', version: '2.1.0', percent: 5 }
    ] as UpdatePhase[]) {
      const open = vi.fn(async () => true)
      await createUpdateHandlers(service(phase), open, vi.fn()).openReleasePage()
      expect(open).toHaveBeenCalledWith(
        'https://github.com/mrgodhani/raven-reader/releases/tag/v2.1.0'
      )
    }
  })

  it('opens the running version’s page when nothing newer is on offer', async () => {
    const open = vi.fn(async () => true)
    await createUpdateHandlers(service(), open, vi.fn()).openReleasePage()
    expect(open).toHaveBeenCalledWith(
      'https://github.com/mrgodhani/raven-reader/releases/tag/v2.0.0'
    )
  })

  it('registers each channel, ignoring any argument a caller adds', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const s = service({ phase: 'ready', version: '2.1.0' })
    const open = vi.fn(async () => true)
    registerCapability(
      { handle: (channel, fn) => void handlers.set(channel, fn as never) },
      BRIDGE.update,
      createUpdateHandlers(s, open, vi.fn())
    )
    expect([...handlers.keys()].sort()).toEqual([
      'update:check',
      'update:install',
      'update:openReleasePage',
      'update:setPrefs',
      'update:status'
    ])
    await handlers.get('update:openReleasePage')!({}, 'https://evil.example')
    expect(open).toHaveBeenCalledWith(
      'https://github.com/mrgodhani/raven-reader/releases/tag/v2.1.0'
    )
    handlers.get('update:install')!({}, 'anything')
    expect(s.install).toHaveBeenCalledWith()
  })

  // Characterisation (spec-bridge-capabilities, rows 6 and 7): the calls as they are today.
  it('hands setPrefs the value untouched, and lets a refusal reach the caller', () => {
    const set = vi.fn()
    const h = createUpdateHandlers(service(), vi.fn(), set)
    const value = { autoCheck: false }
    h.setPrefs(value)
    expect(set).toHaveBeenCalledWith(value)
    const refuse = createUpdateHandlers(service(), vi.fn(), () => {
      throw new Error('Invalid update settings')
    })
    expect(() => refuse.setPrefs(1)).toThrow('Invalid update settings')
  })

  it('returns the service’s status object as it is', () => {
    const s = service({ phase: 'downloading', version: '2.1.0', percent: 5 })
    expect(createUpdateHandlers(s, vi.fn(), vi.fn()).status()).toBe(s.status())
  })

  it('opens the running version’s page for a disabled or erroring status', async () => {
    for (const phase of [
      { phase: 'disabled', reason: 'dev' },
      { phase: 'error', error: { code: 'network' }, lastCheckedAt: null }
    ] as UpdatePhase[]) {
      const open = vi.fn(async () => true)
      await createUpdateHandlers(service(phase), open, vi.fn()).openReleasePage()
      expect(open).toHaveBeenCalledWith(
        'https://github.com/mrgodhani/raven-reader/releases/tag/v2.0.0'
      )
    }
  })

  it('rejects the registered setPrefs call when the store refuses, passing the value on', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const set = vi.fn(() => {
      throw new Error('refused')
    })
    registerCapability(
      { handle: (channel, fn) => void handlers.set(channel, fn as never) },
      BRIDGE.update,
      createUpdateHandlers(service(), vi.fn(), set)
    )
    const value = { autoCheck: true }
    expect(() => handlers.get('update:setPrefs')!({}, value)).toThrow('refused')
    expect(set).toHaveBeenCalledWith(value)
    expect(await handlers.get('update:check')!({})).toBeUndefined()
    expect(handlers.get('update:status')!({})).toMatchObject({ current: '2.0.0' })
  })

  it('keeps only autoCheck when the renderer sends more than the preference', () => {
    const { mirror, s, h } = wired()
    h.setPrefs({ autoCheck: false, extra: 'x', nested: { a: 1 } })
    expect(mirror.get('updates')).toEqual({ autoCheck: false })
    expect(s.setPrefs).toHaveBeenCalledWith({ autoCheck: false })
  })
})
