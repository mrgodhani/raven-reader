// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { offerMoveToApplications, type ConflictType, type MovePort } from './moveToApplications'

function fakePort(overrides: Partial<MovePort> = {}): MovePort {
  return {
    platform: 'darwin',
    packaged: true,
    inApplications: () => false,
    declined: async () => false,
    remember: vi.fn(async () => undefined),
    ask: vi.fn(async () => 'move' as const),
    confirmReplace: vi.fn(() => true),
    move: vi.fn(() => true),
    log: vi.fn(),
    ...overrides
  }
}

describe('offerMoveToApplications: when it stays out of the way', () => {
  it.each([
    ['on Linux', { platform: 'linux' as const }],
    ['on a build that is not packaged', { packaged: false }],
    ['when the app is already in Applications', { inApplications: () => true }],
    ['after the reader said Don’t Move', { declined: async () => true }]
  ])('asks nothing %s', async (_, overrides) => {
    const port = fakePort(overrides)
    expect(await offerMoveToApplications(port)).toBe('continue')
    expect(port.ask).not.toHaveBeenCalled()
    expect(port.move).not.toHaveBeenCalled()
  })
})

describe('offerMoveToApplications: the offer', () => {
  it('asks once and, on Move, moves the app and reports the relaunch', async () => {
    const port = fakePort()
    expect(await offerMoveToApplications(port)).toBe('relaunching')
    expect(port.ask).toHaveBeenCalledTimes(1)
    expect(port.move).toHaveBeenCalledTimes(1)
    expect(port.remember).not.toHaveBeenCalled()
  })

  it('on Don’t Move remembers it, moves nothing and carries on', async () => {
    const port = fakePort({ ask: vi.fn(async () => 'keep' as const) })
    expect(await offerMoveToApplications(port)).toBe('continue')
    expect(port.remember).toHaveBeenCalledTimes(1)
    expect(port.move).not.toHaveBeenCalled()
  })

  it('carries on, without remembering, when the move did not happen (a refused admin prompt)', async () => {
    const port = fakePort({ move: vi.fn(() => false) })
    expect(await offerMoveToApplications(port)).toBe('continue')
    expect(port.remember).not.toHaveBeenCalled()
  })

  it('logs a failed move, carries on and does not remember it as a decline', async () => {
    const boom = new Error('copy failed')
    const port = fakePort({
      move: vi.fn(() => {
        throw boom
      })
    })
    expect(await offerMoveToApplications(port)).toBe('continue')
    expect(port.log).toHaveBeenCalledWith(boom)
    expect(port.remember).not.toHaveBeenCalled()
  })

  it('still asks when the saved decision cannot be read, and says why', async () => {
    const boom = new Error('unreadable')
    const port = fakePort({
      declined: async () => {
        throw boom
      }
    })
    expect(await offerMoveToApplications(port)).toBe('relaunching')
    expect(port.log).toHaveBeenCalledWith(boom)
  })

  it('logs and carries on when a decline cannot be saved', async () => {
    const boom = new Error('disk full')
    const port = fakePort({
      ask: vi.fn(async () => 'keep' as const),
      remember: vi.fn(async () => {
        throw boom
      })
    })
    expect(await offerMoveToApplications(port)).toBe('continue')
    expect(port.log).toHaveBeenCalledWith(boom)
  })
})

describe('offerMoveToApplications: a copy already in Applications', () => {
  async function conflict(type: ConflictType, confirm: boolean): Promise<[boolean, MovePort]> {
    let answer = false
    const port = fakePort({
      confirmReplace: vi.fn(() => confirm),
      move: vi.fn((onConflict) => {
        answer = onConflict(type)
        return answer
      })
    })
    await offerMoveToApplications(port)
    return [answer, port]
  }

  it('never replaces a copy that is running, and does not ask', async () => {
    const [answer, port] = await conflict('existsAndRunning', true)
    expect(answer).toBe(false)
    expect(port.confirmReplace).not.toHaveBeenCalled()
  })

  it('replaces a copy that is not running only when the reader agrees', async () => {
    expect((await conflict('exists', true))[0]).toBe(true)
    expect((await conflict('exists', false))[0]).toBe(false)
  })
})
