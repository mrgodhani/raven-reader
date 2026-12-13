// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { RefreshService } from '../../shared/refreshService'

import { BRIDGE } from '../../shared/bridge/capabilities'
import { registerCapability } from '../bridge/register'
import { createSettingsMirror } from '../settings/mirror'
import { defaultMainSettings } from '../settings/testing'
import { createRefreshHandlers } from './ipc'

const handle = vi.fn()

// A real mirror stands in for main: a subscriber plays the service's setPrefs.
function wired() {
  const mirror = createSettingsMirror(defaultMainSettings())
  const s = service()
  mirror.subscribe('refresh', (next) => s.setPrefs(next))
  const h = createRefreshHandlers(s, (value) => mirror.set('refresh', value))
  return { mirror, s, h }
}

function service(): RefreshService & { setPrefs: ReturnType<typeof vi.fn> } {
  return {
    start: vi.fn(),
    setPrefs: vi.fn(),
    setWindowOpen: vi.fn(),
    refreshNow: vi.fn(async () => {}),
    resume: vi.fn(),
    status: vi.fn(() => ({ phase: 'idle', done: 0, total: 0, failed: 0, lastRunAt: null })),
    stop: vi.fn()
  } as never
}

describe('refresh handlers', () => {
  it('passes now and status through', async () => {
    const s = service()
    const h = createRefreshHandlers(s, vi.fn())
    await h.now()
    expect(s.refreshNow).toHaveBeenCalled()
    expect(h.status().phase).toBe('idle')
  })

  it('repairs the prefs it is given before they reach the service', () => {
    const { s, h, mirror } = wired()
    h.setPrefs({ mode: 'manual', intervalMinutes: -1, cron: 5, keepRunning: 'no' })
    const repaired = {
      mode: 'manual',
      intervalMinutes: 30,
      cron: '0 7 * * *',
      keepRunning: true
    }
    expect(s.setPrefs).toHaveBeenCalledWith(repaired)
    expect(mirror.get('refresh')).toEqual(repaired)
  })

  it('refuses a call that is not an object', () => {
    const { s, h, mirror } = wired()
    const before = mirror.get('refresh')
    expect(() => h.setPrefs('every minute')).toThrow('Invalid refresh settings')
    expect(s.setPrefs).not.toHaveBeenCalled()
    expect(mirror.get('refresh')).toBe(before)
  })

  // Characterisation (spec-bridge-capabilities, rows 6 and 7): the calls as they are today.
  it('hands setPrefs the value untouched, and lets a refusal reach the caller', () => {
    const set = vi.fn()
    const value = { mode: 'manual' }
    createRefreshHandlers(service(), set).setPrefs(value)
    expect(set).toHaveBeenCalledWith(value)
    const refuse = createRefreshHandlers(service(), () => {
      throw new Error('Invalid refresh settings')
    })
    expect(() => refuse.setPrefs(1)).toThrow('Invalid refresh settings')
  })

  it('returns the service’s status', () => {
    const s = service()
    expect(createRefreshHandlers(s, vi.fn()).status()).toEqual({
      phase: 'idle',
      done: 0,
      total: 0,
      failed: 0,
      lastRunAt: null
    })
  })

  it('registers now, status and setPrefs, ignoring arguments a caller adds', async () => {
    handle.mockClear()
    const s = service()
    const set = vi.fn()
    registerCapability({ handle }, BRIDGE.refresh, createRefreshHandlers(s, set))
    const by = new Map(handle.mock.calls.map((c) => [c[0], c[1]]))
    expect([...by.keys()].sort()).toEqual(['refresh:now', 'refresh:setPrefs', 'refresh:status'])
    await by.get('refresh:now')({}, 'x')
    expect(s.refreshNow).toHaveBeenCalledWith()
    expect(by.get('refresh:status')({}, 'x')).toMatchObject({ phase: 'idle' })
    by.get('refresh:setPrefs')({}, { mode: 'manual' })
    expect(set).toHaveBeenCalledWith({ mode: 'manual' })
  })
})
