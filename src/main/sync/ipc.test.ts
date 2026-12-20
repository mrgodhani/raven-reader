// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { CodedError } from '../../shared/errors'
import type { SecretResult } from '../../shared/types'
import type { AccountSyncStatus, SyncAccountRef } from '../../shared/sync/types'
import { createSettingsMirror, type SettingsMirror } from '../settings/mirror'
import { defaultMainSettings } from '../settings/testing'
import { createSyncHandlers, type SyncHandlerDeps } from './ipc'
import type { SyncService } from './service'

// A row whose adapter hasn't shipped: FreshRSS stands in for one here, whatever the real table says.
vi.mock('../../shared/sync/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/sync/services')>()
  const SERVICES = { ...actual.SERVICES, freshrss: { ...actual.SERVICES.freshrss, protocol: null } }
  return {
    ...actual,
    SERVICES,
    serviceOf: (id: keyof typeof SERVICES) => SERVICES[id],
    isSyncable: (id: keyof typeof SERVICES) => SERVICES[id].protocol !== null
  }
})

const SECRET = 'hunter2-very-secret'

type VerifyResult = { ok: true } | { ok: false; error: CodedError }

function fakeService(verify: VerifyResult | (() => Promise<VerifyResult>) = { ok: true }): {
  service: SyncService
  calls: Record<string, unknown[][]>
} {
  const calls: Record<string, unknown[][]> = {}
  const note = (name: string, args: unknown[]): void => void (calls[name] ??= []).push(args)
  const service: SyncService = {
    setAccounts: (refs) => note('setAccounts', [refs]),
    syncAll: async () => note('syncAll', []),
    syncNow: async (id) => note('syncNow', [id]),
    onQueued: (ids) => note('onQueued', [ids]),
    status: () => [
      {
        accountId: 'feedbin-1',
        phase: 'failed',
        lastSyncAt: '2026-12-01T10:00:00.000Z',
        error: { code: 'http', status: 502 },
        pending: 3,
        // a field the contract doesn't have must not cross the bridge
        extra: 'x'
      } as AccountSyncStatus
    ],
    verify: async (ref, secret) => {
      note('verify', [ref, secret])
      return typeof verify === 'function' ? verify() : verify
    },
    signedIn: (id) => note('signedIn', [id]),
    stop: () => note('stop', [])
  }
  return { service, calls }
}

function fakeSecrets(result: SecretResult = { ok: true }): {
  secrets: SyncHandlerDeps['secrets']
  map: Map<string, string>
} {
  const map = new Map<string, string>()
  return {
    map,
    secrets: {
      set: async (name, value) => {
        if (result.ok) map.set(name, value)
        return result
      }
    }
  }
}

function freshMirror(): SettingsMirror {
  return createSettingsMirror(defaultMainSettings())
}

function setup(
  options: {
    verify?: VerifyResult | (() => Promise<VerifyResult>)
    secret?: SecretResult
    accounts?: SyncAccountRef[]
    keychainUsable?: () => boolean
  } = {}
): {
  h: ReturnType<typeof createSyncHandlers>
  calls: Record<string, unknown[][]>
  map: Map<string, string>
  bound: Map<string, string>
  mirror: SettingsMirror
} {
  const { service, calls } = fakeService(options.verify)
  const { secrets, map } = fakeSecrets(options.secret)
  const bound = new Map<string, string>()
  // The real mirror, with the service's setAccounts listening as it does in main.
  const mirror = freshMirror()
  mirror.subscribe('accounts', (next) => service.setAccounts(next))
  if (options.accounts) mirror.set('accounts', options.accounts)
  const h = createSyncHandlers({
    service,
    secrets,
    binding: { bind: async (name, scope) => void bound.set(name, scope) },
    accounts: () => mirror.get('accounts'),
    setAccounts: (value) => mirror.set('accounts', value),
    keychainUsable: options.keychainUsable
  })
  return { h, calls, map, bound, mirror }
}

const feedbinInput = {
  accountId: 'feedbin-m1x2',
  service: 'feedbin',
  username: ' me@example.com ',
  secret: SECRET
}
const minifluxInput = {
  accountId: 'miniflux-m1x2',
  service: 'miniflux',
  serverUrl: ' https://reader.example.com ',
  secret: SECRET
}
const unsupportedInput = {
  accountId: 'freshrss-m1x2',
  service: 'freshrss',
  serverUrl: 'https://rss.example.com',
  username: 'me',
  secret: SECRET
}

const leaks = (value: unknown): boolean => JSON.stringify(value ?? null).includes(SECRET)

describe('sync:verifyAndSave binds the secret to where it goes', () => {
  it('binds a user-server account to its server origin', async () => {
    const { h, bound } = setup()
    await h.verifyAndSave(minifluxInput)
    expect([...bound]).toEqual([['account.miniflux-m1x2', 'https://reader.example.com']])
  })

  it('binds a fixed-server account to the fixed origin, whatever address was sent', async () => {
    const { h, bound } = setup()
    await h.verifyAndSave({ ...feedbinInput, serverUrl: 'https://evil.example' })
    expect([...bound]).toEqual([['account.feedbin-m1x2', 'https://api.feedbin.com']])
  })

  it('binds a service that is only stored, not verified, to its server too', async () => {
    const { h, bound, calls } = setup()
    await h.verifyAndSave(unsupportedInput)
    expect(calls.verify).toBeUndefined()
    expect([...bound]).toEqual([['account.freshrss-m1x2', 'https://rss.example.com']])
  })

  it('binds nothing when the check fails, the keychain refuses or the address is bad', async () => {
    const a = setup({ verify: { ok: false, error: { code: 'http', status: 401 } } })
    await a.h.verifyAndSave(minifluxInput)
    const b = setup({ secret: { ok: false, error: 'unavailable' } })
    await b.h.verifyAndSave(minifluxInput)
    const c = setup()
    await c.h.verifyAndSave({ ...minifluxInput, serverUrl: 'nope' })
    expect(a.bound.size + b.bound.size + c.bound.size).toBe(0)
  })
})

describe('sync:verifyAndSave', () => {
  it('verifies a syncable account against its fixed origin, then saves the secret', async () => {
    const { h, calls, map } = setup()
    const result = await h.verifyAndSave({ ...feedbinInput, serverUrl: 'https://evil.example' })
    expect(result).toEqual({ ok: true })
    expect(calls.verify).toEqual([
      [
        {
          id: 'feedbin-m1x2',
          service: 'feedbin',
          serverUrl: 'https://api.feedbin.com',
          username: 'me@example.com'
        },
        SECRET
      ]
    ])
    expect(map.get('account.feedbin-m1x2')).toBe(SECRET)
    expect(calls.signedIn).toBeUndefined()
    expect(leaks(result)).toBe(false)
  })

  it('tells the service when an existing account signs in again', async () => {
    const existing: SyncAccountRef = {
      id: 'feedbin-m1x2',
      service: 'feedbin',
      serverUrl: 'https://api.feedbin.com',
      username: 'me@example.com'
    }
    const { h, calls } = setup({ accounts: [existing] })
    expect(await h.verifyAndSave(feedbinInput)).toEqual({ ok: true })
    expect(calls.signedIn).toEqual([['feedbin-m1x2']])
  })

  it('treats an account saved through setAccounts as existing', async () => {
    const ref: SyncAccountRef = {
      id: 'feedbin-m1x2',
      service: 'feedbin',
      serverUrl: 'https://api.feedbin.com',
      username: 'me@example.com'
    }
    const { h, calls } = setup()
    await h.setAccounts([ref])
    expect(await h.verifyAndSave(feedbinInput)).toEqual({ ok: true })
    expect(calls.signedIn).toEqual([['feedbin-m1x2']])
  })

  it.each<CodedError>([{ code: 'sync-auth' }, { code: 'network' }, { code: 'http', status: 500 }])(
    'stores nothing and passes on %j',
    async (error) => {
      const { h, calls, map } = setup({ verify: { ok: false, error } })
      const result = await h.verifyAndSave(feedbinInput)
      expect(result).toEqual({ ok: false, error })
      expect(map.size).toBe(0)
      expect(calls.signedIn).toBeUndefined()
      expect(leaks(result)).toBe(false)
    }
  )

  it('rebuilds the error it passes on, so nothing else rides along', async () => {
    const { h } = setup({
      verify: { ok: false, error: { code: 'sync-auth', detail: SECRET } as unknown as CodedError }
    })
    const result = await h.verifyAndSave(feedbinInput)
    expect(result).toEqual({ ok: false, error: { code: 'sync-auth' } })
    expect(leaks(result)).toBe(false)
  })

  it('answers check-failed, without the secret or a log of it, when verify throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { h, map } = setup({
      verify: async () => {
        throw new Error(`boom ${SECRET}`)
      }
    })
    const result = await h.verifyAndSave(feedbinInput)
    expect(result).toEqual({ ok: false, error: { code: 'check-failed' } })
    expect(map.size).toBe(0)
    expect(leaks(result)).toBe(false)
    for (const call of [...warn.mock.calls, ...error.mock.calls]) expect(leaks(call)).toBe(false)
    warn.mockRestore()
    error.mockRestore()
  })

  it('maps a keychain refusal to keychain-unavailable', async () => {
    const { h, map } = setup({ secret: { ok: false, error: 'unavailable' } })
    const result = await h.verifyAndSave(feedbinInput)
    expect(result).toEqual({ ok: false, error: { code: 'keychain-unavailable' } })
    expect(map.size).toBe(0)
  })

  it('refuses before contacting the service when the keychain would store plain text', async () => {
    const { h, calls, map } = setup({ keychainUsable: () => false })
    expect(await h.verifyAndSave(feedbinInput)).toEqual({
      ok: false,
      error: { code: 'keychain-unavailable' }
    })
    expect(await h.verifyAndSave(minifluxInput)).toEqual({
      ok: false,
      error: { code: 'keychain-unavailable' }
    })
    expect(calls.verify).toBeUndefined()
    expect(map.size).toBe(0)
  })

  it('answers save-failed when writing the secret throws', async () => {
    const { service } = fakeService()
    const h = createSyncHandlers({
      service,
      secrets: {
        set: async () => {
          throw new Error(`disk full ${SECRET}`)
        }
      },
      binding: { bind: async () => {} },
      accounts: () => [],
      setAccounts: () => undefined
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await h.verifyAndSave(feedbinInput)
    expect(result).toEqual({ ok: false, error: { code: 'save-failed' } })
    for (const call of warn.mock.calls) expect(leaks(call)).toBe(false)
    warn.mockRestore()
  })

  it('only stores the secret for a service without an adapter', async () => {
    const { h, calls, map } = setup()
    expect(await h.verifyAndSave(unsupportedInput)).toEqual({ ok: true })
    expect(calls.verify).toBeUndefined()
    expect(map.get('account.freshrss-m1x2')).toBe(SECRET)
  })

  it('verifies a user-server account at its normalised address', async () => {
    const { h, calls, map } = setup()
    const result = await h.verifyAndSave({
      ...minifluxInput,
      serverUrl: ' https://reader.example.com/miniflux/v1/ '
    })
    expect(result).toEqual({ ok: true })
    expect(calls.verify).toEqual([
      [
        {
          id: 'miniflux-m1x2',
          service: 'miniflux',
          serverUrl: 'https://reader.example.com/miniflux',
          username: ''
        },
        SECRET
      ]
    ])
    expect(map.get('account.miniflux-m1x2')).toBe(SECRET)
  })

  it.each([
    'ftp://reader.example.com',
    'javascript:alert(1)',
    'https://user:pw@reader.example.com',
    'reader.example.com',
    ''
  ])('refuses the user server %j as not-web-address, storing nothing', async (serverUrl) => {
    const { h, map } = setup()
    expect(await h.verifyAndSave({ ...minifluxInput, serverUrl })).toEqual({
      ok: false,
      error: { code: 'not-web-address' }
    })
    expect(map.size).toBe(0)
  })

  it('refuses a user server that is missing', async () => {
    const { h, map } = setup()
    const { serverUrl: _omit, ...input } = minifluxInput
    void _omit
    expect(await h.verifyAndSave(input)).toEqual({
      ok: false,
      error: { code: 'not-web-address' }
    })
    expect(map.size).toBe(0)
  })

  it.each([
    null,
    'x',
    {},
    { ...feedbinInput, accountId: '' },
    { ...feedbinInput, accountId: 'Feedbin 1' },
    { ...feedbinInput, accountId: 'a'.repeat(201) },
    { ...feedbinInput, service: 'inoreader' },
    { ...feedbinInput, secret: '' },
    { ...feedbinInput, secret: 5 },
    { ...feedbinInput, secret: 'x'.repeat(5000) },
    { ...feedbinInput, username: 5 },
    { ...feedbinInput, username: 'x'.repeat(1000) }
  ])('refuses malformed input %#', async (input) => {
    const { h, calls, map } = setup()
    const result = await h.verifyAndSave(input)
    expect(result).toEqual({ ok: false, error: { code: 'check-failed' } })
    expect(calls.verify).toBeUndefined()
    expect(map.size).toBe(0)
  })

  it('refuses to sign in again as a different service', async () => {
    const existing: SyncAccountRef = {
      id: 'feedbin-m1x2',
      service: 'miniflux',
      serverUrl: 'https://reader.example.com',
      username: ''
    }
    const { h, calls, map } = setup({ accounts: [existing] })
    expect(await h.verifyAndSave(feedbinInput)).toEqual({
      ok: false,
      error: { code: 'check-failed' }
    })
    expect(calls.verify).toBeUndefined()
    expect(map.size).toBe(0)
  })
})

describe('sync:syncNow', () => {
  it('passes a valid account id through', async () => {
    const { h, calls } = setup()
    await h.syncNow('feedbin-1')
    expect(calls.syncNow).toEqual([['feedbin-1']])
  })
  it.each([5, '', null, 'a'.repeat(201)])('refuses %j', async (id) => {
    const { h, calls } = setup()
    await expect(h.syncNow(id)).rejects.toThrow()
    expect(calls.syncNow).toBeUndefined()
  })
})

describe('sync:status', () => {
  it('rebuilds each status from the contract’s fields', async () => {
    const { h } = setup()
    expect(await h.status()).toEqual([
      {
        accountId: 'feedbin-1',
        phase: 'failed',
        lastSyncAt: '2026-12-01T10:00:00.000Z',
        error: { code: 'http', status: 502 },
        pending: 3
      }
    ])
  })
})

describe('sync:setAccounts', () => {
  it('validates and rebuilds the list before the service sees it', async () => {
    const { h, calls } = setup()
    await h.setAccounts([
      {
        id: 'feedbin-1',
        service: 'feedbin',
        serverUrl: 'https://elsewhere.example',
        username: 'me@example.com',
        hasSecret: true,
        secret: SECRET
      },
      { id: 'miniflux-1', service: 'miniflux', serverUrl: 'javascript:x', username: '' },
      { id: 5 }
    ])
    expect(calls.setAccounts).toEqual([
      [
        [
          {
            id: 'feedbin-1',
            service: 'feedbin',
            serverUrl: 'https://api.feedbin.com',
            username: 'me@example.com'
          }
        ]
      ]
    ])
    expect(leaks(calls.setAccounts)).toBe(false)
  })

  it('refuses something that is not a list, rather than forgetting every account', async () => {
    const { h, calls, mirror } = setup()
    for (const v of [null, 'x', {}, 5]) {
      await expect(h.setAccounts(v)).rejects.toThrow('Invalid accounts')
    }
    await expect(h.setAccounts(new Array(1001).fill({}))).rejects.toThrow('Invalid accounts')
    expect(calls.setAccounts).toBeUndefined()
    expect(mirror.get('accounts')).toEqual([])
  })

  it('refuses a list longer than 1000 and keeps the accounts it has', async () => {
    const { h, calls, mirror } = setup()
    const ref = {
      id: 'feedbin-1',
      service: 'feedbin',
      serverUrl: 'https://api.feedbin.com',
      username: 'me@example.com'
    }
    await h.setAccounts([ref])
    await expect(h.setAccounts(new Array(1001).fill(ref))).rejects.toThrow('Invalid accounts')
    expect(calls.setAccounts).toEqual([[[ref]]])
    expect(mirror.get('accounts')).toEqual([ref])
  })

  it('accepts an empty list (every account removed)', async () => {
    const { h, calls, mirror } = setup()
    await h.setAccounts([])
    expect(calls.setAccounts).toEqual([[[]]])
    expect(mirror.get('accounts')).toEqual([])
  })
})

describe('handler replies and secrecy (characterisation)', () => {
  const spyConsole = (): ReturnType<typeof vi.spyOn>[] =>
    (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined)
    )

  it('status keeps only the code, plus the status for http, in each error', async () => {
    const statuses = [
      { accountId: 'a', phase: 'failed', lastSyncAt: null, error: null, pending: 0 },
      {
        accountId: 'b',
        phase: 'failed',
        lastSyncAt: null,
        error: { code: 'sync-server', status: 500, detail: SECRET },
        pending: 1
      },
      {
        accountId: 'c',
        phase: 'failed',
        lastSyncAt: null,
        error: { code: 'http', status: 429, detail: SECRET },
        pending: 2
      }
    ] as unknown as AccountSyncStatus[]
    const { service } = fakeService()
    service.status = () => statuses
    const h = createSyncHandlers({
      service,
      secrets: fakeSecrets().secrets,
      binding: { bind: async () => {} },
      accounts: () => [],
      setAccounts: () => undefined
    })
    const result = await h.status()
    expect(result.map((s) => s.error)).toStrictEqual([
      null,
      { code: 'sync-server' },
      { code: 'http', status: 429 }
    ])
    expect(leaks(result)).toBe(false)
  })

  it('status is an empty list when no account exists', async () => {
    const { service } = fakeService()
    service.status = () => []
    const h = createSyncHandlers({
      service,
      secrets: fakeSecrets().secrets,
      binding: { bind: async () => {} },
      accounts: () => [],
      setAccounts: () => undefined
    })
    expect(await h.status()).toEqual([])
  })

  it('keeps an http error’s status when verify fails with one, and drops the rest', async () => {
    const { h, map } = setup({
      verify: {
        ok: false,
        error: { code: 'http', status: 503, detail: SECRET } as unknown as CodedError
      }
    })
    const result = await h.verifyAndSave(feedbinInput)
    expect(result).toStrictEqual({ ok: false, error: { code: 'http', status: 503 } })
    expect(map.size).toBe(0)
  })

  it('never lets the secret into a reply, an error or the console, on any path', async () => {
    const spies = spyConsole()
    const replies: unknown[] = []
    const errors: unknown[] = []
    const run = async (h: ReturnType<typeof setup>['h'], input: unknown): Promise<void> => {
      try {
        replies.push(await h.verifyAndSave(input))
      } catch (e) {
        errors.push(String(e))
      }
    }
    await run(setup().h, feedbinInput)
    await run(setup({ verify: { ok: false, error: { code: 'sync-auth' } } }).h, feedbinInput)
    await run(
      setup({
        verify: async () => {
          throw new Error('verify failed')
        }
      }).h,
      feedbinInput
    )
    await run(setup({ secret: { ok: false, error: 'unavailable' } }).h, feedbinInput)
    await run(setup().h, { ...minifluxInput, serverUrl: 'ftp://x' })
    await run(setup().h, { ...feedbinInput, accountId: '' })
    const { service } = fakeService()
    const throwing = createSyncHandlers({
      service,
      secrets: {
        set: async () => {
          throw new Error('disk full')
        }
      },
      binding: { bind: async () => {} },
      accounts: () => [],
      setAccounts: () => undefined
    })
    await run(throwing, feedbinInput)
    expect(replies).toContainEqual({ ok: false, error: { code: 'save-failed' } })
    expect(leaks([replies, errors])).toBe(false)
    for (const spy of spies) expect(leaks(spy.mock.calls)).toBe(false)
  })

  it('logs a fixed line, no account and no error object, when saving the secret throws', async () => {
    const [, , warn, error] = spyConsole()
    const { service } = fakeService()
    const h = createSyncHandlers({
      service,
      secrets: {
        set: async () => {
          throw new Error(`disk full ${SECRET}`)
        }
      },
      binding: { bind: async () => {} },
      accounts: () => [],
      setAccounts: () => undefined
    })
    await h.verifyAndSave(feedbinInput)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]).toHaveLength(1)
    expect(typeof warn.mock.calls[0][0]).toBe('string')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('feedbin-m1x2')
    expect(error).not.toHaveBeenCalled()
  })

  it('syncNow resolves with nothing and the service hears the same id', async () => {
    const { h, calls } = setup()
    expect(await h.syncNow('a'.repeat(200))).toBeUndefined()
    expect(calls.syncNow).toEqual([['a'.repeat(200)]])
    await expect(h.syncNow(undefined)).rejects.toThrow('Invalid account')
  })

  it('setAccounts resolves with nothing', async () => {
    const { h } = setup()
    expect(await h.setAccounts([])).toBeUndefined()
  })
})
