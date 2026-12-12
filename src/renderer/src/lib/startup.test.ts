import { describe, expect, it, vi } from 'vitest'
import { runStartup, type StartupSteps } from './startup'

/** Steps that record when they start and finish; one can be held open to test ordering. */
function harness(overrides: Partial<StartupSteps> = {}) {
  const log: string[] = []
  const step =
    (name: string): (() => Promise<void>) =>
    async () => {
      log.push(`start:${name}`)
      await Promise.resolve()
      log.push(`end:${name}`)
    }
  const steps: StartupSteps = {
    settings: step('settings'),
    i18n: step('i18n'),
    library: step('library'),
    refresh: step('refresh'),
    proxy: step('proxy'),
    ai: step('ai'),
    sync: step('sync'),
    update: step('update'),
    mount: () => log.push('mount'),
    ...overrides
  }
  return { log, steps }
}

describe('runStartup', () => {
  it('reads settings first, then the language and library, and mounts before anything else', async () => {
    const { log, steps } = harness()
    await runStartup(steps)
    await vi.waitFor(() => expect(log).toContain('end:update'))
    const at = (entry: string): number => log.indexOf(entry)
    expect(at('end:settings')).toBeLessThan(at('start:i18n'))
    expect(at('end:settings')).toBeLessThan(at('start:library'))
    expect(at('end:i18n')).toBeLessThan(at('mount'))
    expect(at('end:library')).toBeLessThan(at('mount'))
    for (const later of ['refresh', 'proxy', 'ai', 'sync', 'update']) {
      expect(at(`start:${later}`), later).toBeGreaterThan(at('mount'))
    }
  })

  it('starts the language and the library together', async () => {
    const { log, steps } = harness()
    await runStartup(steps)
    expect(log.indexOf('start:library')).toBeLessThan(log.indexOf('end:i18n'))
  })

  it('does not wait for the slow background steps to mount', async () => {
    const never = new Promise<void>(() => {})
    const { log, steps } = harness({ ai: () => never, sync: () => never })
    await runStartup(steps)
    expect(log).toContain('mount')
  })

  it('runs the preview between the AI step and the sync and update steps', async () => {
    const { log, steps } = harness({
      preview: async () => void log.push('preview')
    })
    await runStartup(steps, { backgroundAfterMount: false })
    const at = (entry: string): number => log.indexOf(entry)
    expect(at('end:ai')).toBeLessThan(at('preview'))
    expect(at('preview')).toBeLessThan(at('start:sync'))
    expect(at('preview')).toBeLessThan(at('start:update'))
    // With the background steps held back, a preview state is in place at the first paint.
    expect(at('end:update')).toBeLessThan(at('mount'))
  })

  it('logs a failing background step and still runs the others', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { log, steps } = harness({
      ai: () => Promise.reject(new Error('no bridge'))
    })
    await runStartup(steps)
    await vi.waitFor(() => expect(log).toContain('end:update'))
    expect(error).toHaveBeenCalled()
    expect(log).toContain('end:sync')
  })

  it('fails when settings cannot be read, so nothing mounts on a broken start', async () => {
    const { log, steps } = harness({ settings: () => Promise.reject(new Error('disk')) })
    await expect(runStartup(steps)).rejects.toThrow('disk')
    expect(log).not.toContain('mount')
  })
})
