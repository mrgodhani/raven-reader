// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { RefreshService } from '../../shared/refreshService'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

const { createRefreshHandlers } = await import('./ipc')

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
    const h = createRefreshHandlers(s)
    await h.now()
    expect(s.refreshNow).toHaveBeenCalled()
    expect(h.status().phase).toBe('idle')
  })

  it('repairs the prefs it is given before they reach the service', () => {
    const s = service()
    createRefreshHandlers(s).setPrefs({
      mode: 'manual',
      intervalMinutes: -1,
      cron: 5,
      keepRunning: 'no'
    })
    expect(s.setPrefs).toHaveBeenCalledWith({
      mode: 'manual',
      intervalMinutes: 30,
      cron: '0 7 * * *',
      keepRunning: true
    })
  })

  it('refuses a call that is not an object', () => {
    const s = service()
    expect(() => createRefreshHandlers(s).setPrefs('every minute')).toThrow()
    expect(s.setPrefs).not.toHaveBeenCalled()
  })
})
