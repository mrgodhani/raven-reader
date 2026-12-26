import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { AccountSyncStatus } from '@shared/sync/types'
import type { SyncAccount } from '@shared/types'
import { setBridge } from '@/lib/bridge/port'
import { WEB } from '@/lib/bridge/web'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import AccountsSettings from './AccountsSettings.vue'

const secrets = {
  set: vi.fn(async () => ({ ok: true })),
  has: vi.fn(async () => true),
  delete: vi.fn(async () => undefined)
}

// The sync store is mocked with the contract's shape; the bridge underneath is not reached.
const hoisted = vi.hoisted(() => ({ statuses: {} as Record<string, unknown> }))
const sync = {
  verifyAndSave: vi.fn(async (...args: unknown[]) => ({ ok: args.length >= 0 }) as unknown),
  syncNow: vi.fn(async (...args: unknown[]) => void args.length),
  pushAccounts: vi.fn(async () => undefined)
}
vi.mock('@/stores/sync', () => ({
  useSyncStore: () => ({
    ...sync,
    get statuses() {
      return hoisted.statuses
    },
    statusOf: (id: string) => hoisted.statuses[id]
  })
}))
const statuses = reactive(hoisted.statuses) as Record<string, AccountSyncStatus>
hoisted.statuses = statuses
const setStatus = (s: Partial<AccountSyncStatus> & { accountId: string }): void => {
  statuses[s.accountId] = reactive({
    phase: 'idle',
    lastSyncAt: null,
    error: null,
    pending: 0,
    waitingEdits: 0,
    refusedEdits: 0,
    canManage: true,
    ...s
  }) as AccountSyncStatus
}

// A service with no adapter, to check what the form shows for one.
vi.mock('@shared/sync/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/sync/services')>()
  // Miniflux stands in as a service with no adapter; testsvc as a fixed-origin one.
  const SERVICES = {
    ...actual.SERVICES,
    miniflux: { ...actual.SERVICES.miniflux, protocol: null },
    testsvc: {
      id: 'testsvc',
      name: 'Testsvc',
      protocol: null,
      auth: { kind: 'basic' },
      server: { kind: 'fixed', origin: 'https://api.testsvc.example' },
      fields: {
        blurb: 'settings.accounts.blurbMiniflux',
        secret: 'settings.accounts.apiKey',
        enterSecret: 'settings.accounts.enterApiKey',
        username: 'settings.accounts.email',
        enterUsername: 'settings.accounts.enterEmail'
      }
    }
  }
  return {
    ...actual,
    SERVICES,
    serviceOf: (id: string) => (SERVICES as Record<string, unknown>)[id],
    isSyncable: (id: string) =>
      (SERVICES as Record<string, { protocol: unknown }>)[id].protocol !== null
  }
})

const work: SyncAccount = {
  id: 'miniflux-1',
  service: 'miniflux',
  serverUrl: 'https://reader.example.com',
  username: '',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
}

beforeEach(async () => {
  setActivePinia(createPinia())
  secrets.set.mockClear()
  secrets.delete.mockClear()
  sync.verifyAndSave.mockReset()
  sync.verifyAndSave.mockResolvedValue({ ok: true })
  sync.syncNow.mockClear()
  sync.pushAccounts.mockClear()
  for (const k of Object.keys(statuses)) delete statuses[k]
  ;(window as unknown as { api: unknown }).api = { platform: 'darwin', secrets, sync: {} }
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
})

afterEach(() => {
  document.body.innerHTML = ''
})

const mountPage = () => mount(AccountsSettings, { attachTo: document.body })

async function addMiniflux(w: ReturnType<typeof mountPage>, server: string): Promise<void> {
  await w.get('[data-action="add-account"]').trigger('click')
  await w.get('#sync-server').setValue(server)
  await w.get('#sync-secret').setValue('key-123')
  await w.get('[data-add-account-form]').trigger('submit')
  await flushPromises()
}

describe('AccountsSettings', () => {
  it('lists Local first, always there, with no way to remove it', async () => {
    useSettingsStore().state.accounts.push(work)
    const w = mountPage()
    const rows = w.findAll('[data-account-row]')
    expect(rows.map((r) => r.attributes('data-account-row'))).toEqual(['local', 'miniflux-1'])
    await rows[0].trigger('click')
    expect(w.get('[data-account-details]').text()).toContain('On this computer')
    expect(w.find('[data-action="remove-account"]').exists()).toBe(false)
    w.unmount()
  })

  it('keeps sync optional: the add form waits until asked for', async () => {
    const w = mountPage()
    expect(w.find('[data-add-account-form]').exists()).toBe(false)
    await w.get('[data-action="add-account"]').trigger('click')
    expect(w.find('[data-add-account-form]').exists()).toBe(true)
    w.unmount()
  })

  it('adds several accounts of one service, numbering their names, but not the same one twice', async () => {
    const w = mountPage()
    await addMiniflux(w, 'home.example.com')
    // Miniflux signs in with a key alone, so a second account on the same server is allowed.
    await addMiniflux(w, 'home.example.com')
    const settings = useSettingsStore()
    expect(settings.state.accounts.map((a) => a.serverUrl)).toEqual([
      'https://home.example.com',
      'https://home.example.com'
    ])
    expect(settings.state.accounts.map((a) => a.name)).toEqual([undefined, 'Miniflux 2'])
    // The secret goes to the main process, which checks it and keeps it; the renderer never writes it.
    expect(sync.verifyAndSave).toHaveBeenCalledTimes(2)
    expect(sync.verifyAndSave).toHaveBeenCalledWith(
      expect.objectContaining({
        service: 'miniflux',
        serverUrl: 'https://home.example.com',
        secret: 'key-123'
      })
    )
    expect(secrets.set).not.toHaveBeenCalled()

    const addFeedbin = async (): Promise<void> => {
      await w.get('[data-action="add-account"]').trigger('click')
      await w.findAll('[role="radio"]')[2].trigger('click') // Feedbin
      await flushPromises()
      await w.get('#sync-user').setValue('me@example.com')
      await w.get('#sync-secret').setValue('pw')
      await w.get('[data-add-account-form]').trigger('submit')
      await flushPromises()
    }
    await addFeedbin()
    expect(settings.state.accounts).toHaveLength(3)
    await addFeedbin()
    expect(settings.state.accounts).toHaveLength(3)
    expect(w.text()).toContain('This account is already in Raven.')
    w.unmount()
  })

  it('says secure storage is missing under dev:web, and adds nothing', async () => {
    delete (window as unknown as { api?: unknown }).api
    const w = mountPage()
    await addMiniflux(w, 'home.example.com')
    expect(w.text()).toContain('Secure storage isn’t available here')
    expect(sync.verifyAndSave).not.toHaveBeenCalled()
    expect(useSettingsStore().state.accounts).toEqual([])
    w.unmount()
  })

  it('adds an account under dev:web when a preview stands in for sync', async () => {
    delete (window as unknown as { api?: unknown }).api
    setBridge({
      sync: {
        ...WEB.sync,
        verifyAndSave: async () => ({ ok: true }),
        syncNow: async () => undefined,
        status: async () => [],
        setAccounts: async () => undefined,
        onStatus: () => () => undefined
      }
    })
    const w = mountPage()
    await addMiniflux(w, 'home.example.com')
    expect(sync.verifyAndSave).toHaveBeenCalledTimes(1)
    expect(useSettingsStore().state.accounts).toHaveLength(1)
    w.unmount()
  })

  it('adds nothing when the main process refuses the sign-in', async () => {
    sync.verifyAndSave.mockResolvedValueOnce({ ok: false, error: { code: 'sync-auth' } } as never)
    sync.verifyAndSave.mockResolvedValueOnce({
      ok: false,
      error: { code: 'keychain-unavailable' }
    } as never)
    const w = mountPage()
    await addMiniflux(w, 'home.example.com')
    expect(w.text()).toContain('Miniflux didn’t accept these details')
    await w.get('[data-add-account-form]').trigger('submit')
    await flushPromises()
    expect(w.text()).toContain('your system keychain isn’t available')
    expect(useSettingsStore().state.accounts).toEqual([])
    w.unmount()
  })

  it('renames an account, falling back to the service name when cleared', async () => {
    useSettingsStore().state.accounts.push({ ...work })
    const w = mountPage()
    await w.get('[data-account-row="miniflux-1"]').trigger('click')
    const name = w.get('#account-name')
    await name.setValue('Work')
    await name.trigger('change')
    expect(useSettingsStore().state.accounts[0].name).toBe('Work')
    expect(w.get('[data-account-row="miniflux-1"]').text()).toContain('Work')
    await name.setValue('   ')
    await name.trigger('change')
    expect(useSettingsStore().state.accounts[0].name).toBeUndefined()
    expect(w.get('[data-account-row="miniflux-1"]').text()).toContain('Miniflux')
    w.unmount()
  })

  it('removes an account, its key and its library, and returns the reader to Local', async () => {
    const settings = useSettingsStore()
    const library = useLibraryStore()
    settings.state.accounts.push({ ...work })
    settings.state.account = 'miniflux-1'
    library.lib = {
      ...library.lib,
      feeds: [
        ...library.lib.feeds,
        { ...library.lib.feeds[0], id: 'synced', accountId: 'miniflux-1' }
      ]
    }
    const w = mountPage()
    await w.get('[data-account-row="miniflux-1"]').trigger('click')
    await w.get('[data-action="remove-account"]').trigger('click')
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Nothing changes on reader.example.com')
    )
    const confirm = [...document.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Remove account'
    )!
    confirm.click()
    await flushPromises()
    expect(secrets.delete).toHaveBeenCalledWith('account.miniflux-1')
    expect(settings.state.accounts).toEqual([])
    expect(settings.state.account).toBe('local')
    expect(library.lib.feeds.some((f) => f.id === 'synced')).toBe(false)
    w.unmount()
  })

  it('opens straight to the add form when the switcher asked for it', () => {
    useUiStore().addAccountRequested = true
    const w = mountPage()
    expect(w.find('[data-add-account-form]').exists()).toBe(true)
    expect(useUiStore().addAccountRequested).toBe(false)
    w.unmount()
  })

  it('renders the add form from the registry, so a descriptor added there appears with its fields', async () => {
    const w = mountPage()
    await w.get('[data-action="add-account"]').trigger('click')
    const radios = w.findAll('[role="radio"]')
    expect(radios).toHaveLength(4)
    await radios[3].trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Testsvc')
    expect(w.find('#sync-server').exists()).toBe(false) // fixed server
    expect(w.find('#sync-user').exists()).toBe(true)
    await w.get('#sync-user').setValue('me@example.com')
    await w.get('#sync-secret').setValue('k')
    await w.get('[data-add-account-form]').trigger('submit')
    await flushPromises()
    expect(sync.verifyAndSave).toHaveBeenCalledWith(
      expect.objectContaining({ service: 'testsvc', serverUrl: 'https://api.testsvc.example' })
    )
    w.unmount()
  })

  it('shows Checking… while verifying and says why in place on a network error', async () => {
    let finish!: (v: unknown) => void
    sync.verifyAndSave.mockReturnValueOnce(new Promise((r) => (finish = r)))
    const w = mountPage()
    await w.get('[data-action="add-account"]').trigger('click')
    await w.findAll('[role="radio"]')[2].trigger('click') // Feedbin: has an adapter
    await flushPromises()
    await w.get('#sync-user').setValue('me@example.com')
    await w.get('#sync-secret').setValue('k')
    await w.get('[data-add-account-form]').trigger('submit')
    expect(w.get('[data-add-account-form] button[type="submit"]').text()).toBe('Checking…')
    finish({ ok: false, error: { code: 'timeout' } })
    await flushPromises()
    expect(w.get('[data-add-account-form]').text()).not.toContain('Checking…')
    expect(w.find('[role="alert"]').exists()).toBe(true)
    expect(useSettingsStore().state.accounts).toEqual([])
    expect(sync.pushAccounts).not.toHaveBeenCalled()
    w.unmount()
  })

  it('saves the server address as the service is reached, without an endpoint path pasted on', async () => {
    const w = mountPage()
    await addMiniflux(w, ' https://home.example.com/miniflux/v1/ ')
    expect(sync.verifyAndSave).toHaveBeenCalledWith(
      expect.objectContaining({ serverUrl: 'https://home.example.com/miniflux' })
    )
    expect(useSettingsStore().state.accounts[0].serverUrl).toBe('https://home.example.com/miniflux')
    w.unmount()
  })

  it('says under the server address, not the key, when nothing at that address is the service', async () => {
    sync.verifyAndSave.mockResolvedValueOnce({ ok: false, error: { code: 'sync-not-found' } })
    const w = mountPage()
    await addMiniflux(w, 'home.example.com')
    const server = w.get('#sync-server')
    expect(server.attributes('aria-invalid')).toBe('true')
    expect(document.getElementById(server.attributes('aria-describedby')!)?.textContent).toContain(
      'couldn’t find the service at that address'
    )
    expect(w.get('#sync-secret').attributes('aria-invalid')).not.toBe('true')
    expect(useSettingsStore().state.accounts).toEqual([])
    w.unmount()
  })

  it('adds the service’s own hint when it refuses the sign-in, and only then', async () => {
    sync.verifyAndSave.mockResolvedValue({ ok: false, error: { code: 'sync-auth' } })
    const w = mountPage()
    await w.get('[data-action="add-account"]').trigger('click')
    await w.findAll('[role="radio"]')[1].trigger('click') // FreshRSS: has a hint
    await flushPromises()
    await w.get('#sync-server').setValue('fresh.example.com/i/')
    await w.get('#sync-user').setValue('reader')
    await w.get('#sync-secret').setValue('pw')
    await w.get('[data-add-account-form]').trigger('submit')
    await flushPromises()
    expect(sync.verifyAndSave).toHaveBeenCalledWith(
      expect.objectContaining({ service: 'freshrss', serverUrl: 'https://fresh.example.com' })
    )
    const secret = w.get('#sync-secret')
    const described = secret.attributes('aria-describedby')!.split(' ')
    const text = described.map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
    expect(text).toContain('FreshRSS didn’t accept these details')
    expect(text).toContain('API access must be turned on in FreshRSS')

    // Miniflux has no hint: the refusal alone.
    await w.findAll('[role="radio"]')[0].trigger('click')
    await flushPromises()
    await w.get('#sync-server').setValue('home.example.com')
    await w.get('#sync-secret').setValue('k')
    await w.get('[data-add-account-form]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-add-account-form]').text()).toContain('Miniflux didn’t accept')
    expect(w.get('[data-add-account-form]').text()).not.toContain('API access')
    w.unmount()
  })

  it('says Saving…, not Checking…, for a service without an adapter, which checks nothing', async () => {
    let finish!: (v: unknown) => void
    sync.verifyAndSave.mockReturnValueOnce(new Promise((r) => (finish = r)))
    const w = mountPage()
    await w.get('[data-action="add-account"]').trigger('click')
    await w.get('#sync-server').setValue('home.example.com')
    await w.get('#sync-secret').setValue('k')
    await w.get('[data-add-account-form]').trigger('submit')
    expect(w.get('[data-add-account-form] button[type="submit"]').text()).toBe('Saving…')
    finish({ ok: true })
    await flushPromises()
    w.unmount()
  })

  it('on success sends the account list, then starts the first sync for a syncable service only', async () => {
    const w = mountPage()
    await w.get('[data-action="add-account"]').trigger('click')
    await w.findAll('[role="radio"]')[2].trigger('click')
    await flushPromises()
    await w.get('#sync-user').setValue('me@example.com')
    await w.get('#sync-secret').setValue('pw')
    await w.get('[data-add-account-form]').trigger('submit')
    await flushPromises()
    const id = useSettingsStore().state.accounts[0].id
    expect(sync.pushAccounts).toHaveBeenCalledTimes(1)
    expect(sync.syncNow).toHaveBeenCalledWith(id)
    w.unmount()
    const w2 = mountPage()
    sync.syncNow.mockClear()
    await addMiniflux(w2, 'home.example.com') // no adapter yet
    expect(sync.pushAccounts).toHaveBeenCalledTimes(2)
    expect(sync.syncNow).not.toHaveBeenCalled()
    w2.unmount()
  })

  const feedbin: SyncAccount = {
    id: 'feedbin-1',
    service: 'feedbin',
    serverUrl: 'https://api.feedbin.com',
    username: 'me@example.com',
    hasSecret: true,
    addedAt: '2026-11-29T10:00:00Z'
  }

  it('shows the sync state, pending count and Sync now for a syncable account', async () => {
    useSettingsStore().state.accounts.push({ ...feedbin })
    setStatus({
      accountId: 'feedbin-1',
      phase: 'synced',
      lastSyncAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      pending: 3
    })
    const w = mountPage()
    await w.get('[data-account-row="feedbin-1"]').trigger('click')
    const text = w.get('[data-account-details]').text()
    expect(text).toContain('Last synced 5 min ago')
    expect(text).toContain('3 changes waiting to be sent')
    await w.get('[data-action="sync-now"]').trigger('click')
    expect(sync.syncNow).toHaveBeenCalledWith('feedbin-1')
    statuses['feedbin-1'].phase = 'syncing'
    await flushPromises()
    expect(w.get('[data-action="sync-now"]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-account-details]').text()).toContain('Syncing…')
    w.unmount()
  })

  it('says the account has not synced, and why a sync failed', async () => {
    useSettingsStore().state.accounts.push({ ...feedbin })
    const w = mountPage()
    await w.get('[data-account-row="feedbin-1"]').trigger('click')
    expect(w.get('[data-sync-status]').text()).toBe('Not synced yet')
    setStatus({ accountId: 'feedbin-1', phase: 'failed', error: { code: 'timeout' } })
    await flushPromises()
    expect(w.get('[data-sync-status]').text()).toContain('The last sync didn’t finish.')
    w.unmount()
  })

  it('signs in again with the same account id and does not start a sync itself', async () => {
    useSettingsStore().state.accounts.push({ ...feedbin })
    setStatus({ accountId: 'feedbin-1', phase: 'needs-sign-in' })
    const w = mountPage()
    await w.get('[data-account-row="feedbin-1"]').trigger('click')
    expect(w.get('[data-sync-status]').text()).toContain('stopped accepting')
    await w.get('[data-action="sign-in-again"]').trigger('click')
    await w.get('#signin-secret').setValue('new-pw')
    await w.get('[data-sign-in-form]').trigger('submit')
    await flushPromises()
    expect(sync.verifyAndSave).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'feedbin-1', service: 'feedbin', secret: 'new-pw' })
    )
    expect(sync.syncNow).not.toHaveBeenCalled()
    expect(w.find('[data-sign-in-form]').exists()).toBe(false)
    w.unmount()
  })

  it('keeps the sign-in form open and explains when the new details are refused', async () => {
    useSettingsStore().state.accounts.push({ ...feedbin })
    setStatus({ accountId: 'feedbin-1', phase: 'needs-sign-in' })
    sync.verifyAndSave.mockResolvedValueOnce({ ok: false, error: { code: 'sync-auth' } })
    const w = mountPage()
    await w.get('[data-account-row="feedbin-1"]').trigger('click')
    await w.get('[data-action="sign-in-again"]').trigger('click')
    await w.get('#signin-secret').setValue('bad')
    await w.get('[data-sign-in-form]').trigger('submit')
    await flushPromises()
    expect(w.get('[data-sign-in-form]').text()).toContain('Feedbin didn’t accept these details')
    w.unmount()
  })

  it('adds the service’s hint when signing in again is refused', async () => {
    useSettingsStore().state.accounts.push({
      id: 'freshrss-1',
      service: 'freshrss',
      serverUrl: 'https://fresh.example.com',
      username: 'reader',
      hasSecret: true,
      addedAt: '2026-11-29T10:00:00Z'
    })
    setStatus({ accountId: 'freshrss-1', phase: 'needs-sign-in' })
    sync.verifyAndSave.mockResolvedValueOnce({ ok: false, error: { code: 'sync-auth' } })
    const w = mountPage()
    await w.get('[data-account-row="freshrss-1"]').trigger('click')
    await w.get('[data-action="sign-in-again"]').trigger('click')
    await w.get('#signin-secret').setValue('bad')
    await w.get('[data-sign-in-form]').trigger('submit')
    await flushPromises()
    const form = w.get('[data-sign-in-form]').text()
    expect(form).toContain('FreshRSS didn’t accept these details')
    expect(form).toContain('API access must be turned on in FreshRSS')
    w.unmount()
  })

  it('says sync is unavailable for a service with no adapter', async () => {
    useSettingsStore().state.accounts.push({ ...work })
    const w = mountPage()
    await w.get('[data-account-row="miniflux-1"]').trigger('click')
    expect(w.get('[data-sync-unavailable]').text()).toContain(
      'Sync isn’t available for Miniflux yet'
    )
    expect(w.find('[data-action="sync-now"]').exists()).toBe(false)
    w.unmount()
  })

  it('mentions unsent changes in the remove dialog when there are any', async () => {
    useSettingsStore().state.accounts.push({ ...feedbin })
    setStatus({ accountId: 'feedbin-1', phase: 'synced', pending: 1 })
    const w = mountPage()
    await w.get('[data-account-row="feedbin-1"]').trigger('click')
    await w.get('[data-action="remove-account"]').trigger('click')
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        '1 change that hasn’t been sent yet will be discarded.'
      )
    )
    w.unmount()
  })
})
