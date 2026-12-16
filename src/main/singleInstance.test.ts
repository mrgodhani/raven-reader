// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { claimSingleInstance, type SingleInstancePort } from './singleInstance'

function fakePort(overrides: Partial<SingleInstancePort> = {}) {
  let second: (() => void) | undefined
  const port: SingleInstancePort = {
    profile: 'real',
    requestLock: vi.fn(() => true),
    onSecondInstance: (listener) => {
      second = listener
    },
    quit: vi.fn(),
    ...overrides
  }
  return { port, launchSecond: () => second?.() }
}

describe('claimSingleInstance', () => {
  it('holds the lock and brings the open window forward when another copy is started', () => {
    const { port, launchSecond } = fakePort()
    const reveal = vi.fn()
    expect(claimSingleInstance(port, reveal)).toBe(true)
    expect(reveal).not.toHaveBeenCalled()
    launchSecond()
    expect(reveal).toHaveBeenCalledTimes(1)
    expect(port.quit).not.toHaveBeenCalled()
  })

  it('quits the copy that finds the lock taken, without listening for later launches', () => {
    const onSecondInstance = vi.fn()
    const { port } = fakePort({ requestLock: () => false, onSecondInstance })
    expect(claimSingleInstance(port, vi.fn())).toBe(false)
    expect(port.quit).toHaveBeenCalledTimes(1)
    expect(onSecondInstance).not.toHaveBeenCalled()
  })

  it('leaves the sample profile alone, since it has its own library', () => {
    const { port } = fakePort({ profile: 'sample' })
    expect(claimSingleInstance(port, vi.fn())).toBe(true)
    expect(port.requestLock).not.toHaveBeenCalled()
    expect(port.quit).not.toHaveBeenCalled()
  })
})
