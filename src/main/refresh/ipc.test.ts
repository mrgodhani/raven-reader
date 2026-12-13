// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { RefreshService } from '../../shared/refreshService'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

const { createRefreshHandlers } = await import('./ipc')
const { createSettingsMirror } = await import('../settings/mirror')
const { defaultMainSettings } = await import('../settings/testing')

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
})
