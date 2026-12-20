// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodedError } from '../../shared/errors'
import {
  CHECK_INTERVAL_MS,
  FIRST_CHECK_DELAY_MS,
  type InstallKind,
  type UpdateStatus
} from '../../shared/update'
import { createUpdateService, type UpdaterEvents, type UpdaterPort } from './service'

/** A stand-in for electron-updater: each check waits until the test answers it. */
function fakePort(): UpdaterPort & {
  checks: number
  answer(result: { version: string } | null): Promise<void>
  fail(error: unknown): Promise<void>
  events: UpdaterEvents
  installs: number
} {
  let pending: {
    resolve: (v: { version: string } | null) => void
    reject: (e: unknown) => void
  }[] = []
  const port = {
    checks: 0,
    installs: 0,
    events: undefined as unknown as UpdaterEvents,
    check: () =>
      new Promise<{ version: string } | null>((resolve, reject) => {
        port.checks++
        pending.push({ resolve, reject })
      }),
    quitAndInstall: () => {
      port.installs++
    },
    on: (events: UpdaterEvents) => {
      port.events = events
    },
    async answer(result: { version: string } | null) {
      const [next, ...rest] = pending
      pending = rest
      next.resolve(result)
      await vi.advanceTimersByTimeAsync(0)
    },
    async fail(error: unknown) {
      const [next, ...rest] = pending
      pending = rest
      next.reject(error)
      await vi.advanceTimersByTimeAsync(0)
    }
  }
  return port
}

function setup(
  options: {
    kind?: InstallKind
    autoCheck?: boolean
    lastCheckedAt?: string | null
    latest?: () => Promise<{ ok: true; version: string } | { ok: false; error: CodedError }>
    current?: string
  } = {}
) {
  const port = fakePort()
  const statuses: UpdateStatus[] = []
  const saved: string[] = []
  const latestVersion = vi.fn(
    options.latest ?? (async () => ({ ok: true as const, version: '2.0.0' }))
  )
  const service = createUpdateService({
    kind: options.kind ?? 'mac',
    current: options.current ?? '2.0.0',
    port,
    latestVersion,
    prefs: { autoCheck: options.autoCheck ?? true },
    lastCheckedAt: options.lastCheckedAt ?? null,
    saveLastCheckedAt: (iso) => saved.push(iso),
    proxyBlocked: () => false,
    now: () => new Date(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    broadcast: (status) => statuses.push(status),
    log: () => {}
  })
  return { port, service, statuses, saved, latestVersion }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-06T12:00:00.000Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('createUpdateService', () => {
  describe('schedule', () => {
    it('checks 10 seconds after launch, then every six hours', async () => {
      const { port, service } = setup()
      service.start()
      await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS - 1)
      expect(port.checks).toBe(0)
      await vi.advanceTimersByTimeAsync(1)
      expect(port.checks).toBe(1)
      await port.answer(null)
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS - 1)
      expect(port.checks).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(port.checks).toBe(2)
    })

    it('never checks on its own while automatic checks are off', async () => {
      const { port, service } = setup({ autoCheck: false })
      service.start()
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 3)
      expect(port.checks).toBe(0)
    })

    it('still checks by hand while automatic checks are off', async () => {
      const { port, service } = setup({ autoCheck: false })
      service.start()
      void service.check()
      expect(port.checks).toBe(1)
    })

    it('never checks at all from a development build', async () => {
      const { port, service, latestVersion } = setup({ kind: 'unpackaged' })
      service.start()
      await service.check()
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
      expect(port.checks).toBe(0)
      expect(latestVersion).not.toHaveBeenCalled()
      expect(service.status()).toMatchObject({ phase: 'disabled', reason: 'dev', mode: 'none' })
    })

    it('never checks from a Microsoft Store install, which the Store updates', async () => {
      const { port, service, latestVersion } = setup({ kind: 'store' })
      service.start()
      expect(port.checks).toBe(0)
      await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS + CHECK_INTERVAL_MS)
      await service.check()
      service.resume()
      expect(port.checks).toBe(0)
      expect(latestVersion).not.toHaveBeenCalled()
      expect(service.status()).toMatchObject({ mode: 'none', kind: 'store' })
    })

    it('catches up after sleep when the last check is six hours old', async () => {
      const { port, service } = setup({ lastCheckedAt: '2026-12-06T05:59:59.000Z' })
      service.resume()
      expect(port.checks).toBe(1)
    })

    it('does not check after sleep when the last check is recent', async () => {
      const { port, service } = setup({ lastCheckedAt: '2026-12-06T11:00:00.000Z' })
      service.resume()
      expect(port.checks).toBe(0)
    })

    it('stops its timer when the switch is turned off', async () => {
      const { port, service } = setup()
      service.start()
      service.setPrefs({ autoCheck: false })
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
      expect(port.checks).toBe(0)
    })

    it('checks at once when the switch is turned on and a check is due', async () => {
      const { port, service } = setup({ autoCheck: false, lastCheckedAt: null })
      service.start()
      service.setPrefs({ autoCheck: true })
      expect(port.checks).toBe(1)
    })

    it('waits out the interval when the switch is turned on soon after a check', async () => {
      const { port, service } = setup({
        autoCheck: false,
        lastCheckedAt: '2026-12-06T11:00:00.000Z'
      })
      service.start()
      service.setPrefs({ autoCheck: true })
      expect(port.checks).toBe(0)
      await vi.advanceTimersByTimeAsync(5 * 60 * 60 * 1000)
      expect(port.checks).toBe(1)
    })

    it('stops everything on quit', async () => {
      const { port, service } = setup()
      service.start()
      service.stop()
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
      expect(port.checks).toBe(0)
    })
  })

  describe('auto mode', () => {
    it('reports up to date and remembers when it checked', async () => {
      const { port, service, saved } = setup()
      const done = service.check()
      expect(service.status()).toMatchObject({ phase: 'checking' })
      await port.answer(null)
      await done
      expect(service.status()).toMatchObject({
        phase: 'idle',
        lastCheckedAt: '2026-12-06T12:00:00.000Z',
        current: '2.0.0',
        mode: 'auto',
        kind: 'mac'
      })
      expect(saved).toEqual(['2026-12-06T12:00:00.000Z'])
    })

    it('joins a second check to the one running', async () => {
      const { port, service } = setup()
      const a = service.check()
      const b = service.check()
      expect(port.checks).toBe(1)
      await port.answer(null)
      await Promise.all([a, b])
    })

    it('downloads a newer version, then offers it once it is on disk', async () => {
      const { port, service } = setup()
      void service.check()
      await port.answer({ version: '2.1.0' })
      expect(service.status()).toMatchObject({ phase: 'downloading', version: '2.1.0', percent: 0 })
      port.events.onDownloaded('2.1.0')
      expect(service.status()).toMatchObject({ phase: 'ready', version: '2.1.0' })
    })

    it('sends download progress at most every 250 ms', async () => {
      const { port, service, statuses } = setup()
      void service.check()
      await port.answer({ version: '2.1.0' })
      const before = statuses.length
      port.events.onProgress(10)
      port.events.onProgress(20)
      port.events.onProgress(30)
      expect(statuses.length - before).toBe(1)
      await vi.advanceTimersByTimeAsync(250)
      port.events.onProgress(40)
      expect(statuses.at(-1)).toMatchObject({ phase: 'downloading', percent: 40 })
      expect(service.status()).toMatchObject({ percent: 40 })
    })

    it('makes no more checks once an update is ready', async () => {
      const { port, service } = setup()
      service.start()
      await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
      await port.answer({ version: '2.1.0' })
      port.events.onDownloaded('2.1.0')
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 2)
      await service.check()
      service.resume()
      expect(port.checks).toBe(1)
    })

    it('keeps downloading when the switch is turned off', async () => {
      const { port, service } = setup()
      void service.check()
      await port.answer({ version: '2.1.0' })
      service.setPrefs({ autoCheck: false })
      port.events.onDownloaded('2.1.0')
      expect(service.status()).toMatchObject({ phase: 'ready' })
    })

    it('installs only an update that is ready', async () => {
      const { port, service } = setup()
      service.install()
      expect(port.installs).toBe(0)
      void service.check()
      await port.answer({ version: '2.1.0' })
      service.install()
      expect(port.installs).toBe(0)
      port.events.onDownloaded('2.1.0')
      service.install()
      expect(port.installs).toBe(1)
    })

    describe('restarting into a ready update', () => {
      async function ready() {
        const parts = setup()
        void parts.service.check()
        await parts.port.answer({ version: '2.1.0' })
        parts.port.events.onDownloaded('2.1.0')
        return parts
      }

      it('shows an error the installer reports after the update is ready', async () => {
        const { port, service } = await ready()
        service.install()
        port.events.onError(Object.assign(new Error('unlink failed'), { code: 'EACCES' }))
        expect(service.status()).toMatchObject({ phase: 'error', error: { code: 'update-disk' } })
      })

      it('shows an error when the installer fails on the spot', async () => {
        const { port, service } = await ready()
        port.quitAndInstall = () => {
          throw new Error('APPIMAGE env is not defined')
        }
        expect(() => service.install()).not.toThrow()
        expect(service.status()).toMatchObject({ phase: 'error', error: { code: 'update-failed' } })
      })

      it('starts the restart once, however often the button is pressed', async () => {
        const { port, service } = await ready()
        service.install()
        service.install()
        expect(port.installs).toBe(1)
      })

      it('lets the reader check again after a failed restart', async () => {
        const { port, service } = await ready()
        service.install()
        port.events.onError(new Error('boom'))
        void service.check()
        expect(port.checks).toBe(2)
        await port.answer({ version: '2.1.0' })
        port.events.onDownloaded('2.1.0')
        service.install()
        expect(port.installs).toBe(2)
      })
    })

    it('reports a failed check as a code and tries again on schedule', async () => {
      const { port, service } = setup()
      service.start()
      await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
      await port.fail(new Error('net::ERR_INTERNET_DISCONNECTED'))
      expect(service.status()).toMatchObject({ phase: 'error', error: { code: 'network' } })
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
      expect(port.checks).toBe(2)
    })

    it('treats no published release as up to date', async () => {
      const { port, service } = setup()
      void service.check()
      await port.fail(Object.assign(new Error('x'), { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' }))
      expect(service.status()).toMatchObject({ phase: 'idle' })
    })

    it('reports a failed download and checks again later', async () => {
      const { port, service } = setup()
      service.start()
      await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
      await port.answer({ version: '2.1.0' })
      port.events.onError(Object.assign(new Error('x'), { code: 'ERR_CHECKSUM_MISMATCH' }))
      expect(service.status()).toMatchObject({
        phase: 'error',
        error: { code: 'update-signature' }
      })
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
      expect(port.checks).toBe(2)
    })

    it('ignores an updater error that arrives outside a download', async () => {
      const { port, service } = setup()
      port.events.onError(new Error('late'))
      expect(service.status()).toMatchObject({ phase: 'idle' })
    })
  })

  describe('notify mode', () => {
    it('says a newer version is available, and never downloads or installs', async () => {
      const { port, service } = setup({
        kind: 'deb',
        latest: async () => ({ ok: true, version: '2.1.0' })
      })
      await service.check()
      expect(service.status()).toMatchObject({ phase: 'available', version: '2.1.0', kind: 'deb' })
      service.install()
      expect(port.checks).toBe(0)
      expect(port.installs).toBe(0)
    })

    it('is up to date when the latest release is this version', async () => {
      const { service } = setup({ kind: 'snap' })
      await service.check()
      expect(service.status()).toMatchObject({ phase: 'idle', mode: 'notify' })
    })

    it('reports the version check’s coded failure', async () => {
      const { service } = setup({
        kind: 'deb',
        latest: async () => ({ ok: false, error: { code: 'http', status: 404 } })
      })
      await service.check()
      expect(service.status()).toMatchObject({
        phase: 'error',
        error: { code: 'http', status: 404 }
      })
    })

    it('keeps saying a version is available when a later automatic check fails', async () => {
      let answer: { ok: true; version: string } | { ok: false; error: CodedError } = {
        ok: true,
        version: '2.1.0'
      }
      const { service } = setup({ kind: 'deb', latest: async () => answer })
      service.start()
      await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS)
      expect(service.status()).toMatchObject({ phase: 'available' })
      answer = { ok: false, error: { code: 'network' } }
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
      expect(service.status()).toMatchObject({ phase: 'available', version: '2.1.0' })
    })

    it('does not flash “checking” while re-checking an available version', async () => {
      const { service, statuses } = setup({
        kind: 'deb',
        latest: async () => ({ ok: true, version: '2.1.0' })
      })
      await service.check()
      const before = statuses.length
      await service.check()
      expect(statuses.slice(before).some((s) => s.phase === 'checking')).toBe(false)
    })
  })
})
