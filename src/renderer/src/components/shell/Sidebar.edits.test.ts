import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagedEdit } from '@shared/sync/manage'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { openManagedAccount, restoreServices, type ManagedAccount } from '@/test/managedAccount'
import AccountSwitcher from './AccountSwitcher.vue'
import Sidebar from './Sidebar.vue'

let w: VueWrapper
afterEach(() => {
  w?.unmount()
  document.body.innerHTML = ''
  restoreServices()
})

const mountSidebar = (): VueWrapper =>
  (w = mount(Sidebar, { attachTo: document.body, global: { stubs: { teleport: true } } }))

const base = { state: 'waiting', canUndo: true, undoAffects: 0 } as const
const feedEdit = (account: ManagedAccount, title: string, over = {}): ManagedEdit =>
  ({
    ...base,
    id: title,
    subject: 'feed',
    change: 'edit',
    feedId: account.feed(title),
    url: 'https://a.example/feed',
    title,
    ...over
  }) as ManagedEdit
// The dots hold on to the words before them with a no-break space.
const foot = (): string => w.get('[data-sync-status]').text().replaceAll('\u00a0', ' ')
const announced = (): string => w.get('[data-refusal-announcement]').text()

describe('rows with a waiting change', () => {
  it('marks the feed and the folder, in words too, and no refused one', async () => {
    const account = await openManagedAccount()
    await account.setEdits([
      feedEdit(account, 'The Verge'),
      feedEdit(account, 'Ars Technica', { state: 'refused', code: 'sync-not-applied' }),
      {
        ...base,
        id: 'f',
        subject: 'folder',
        change: 'rename',
        folderId: account.folder('Tech'),
        name: 'Technology',
        newName: 'Tech'
      }
    ])
    mountSidebar()
    const mark = (selector: string): string | undefined => {
      const found = w.get(selector).find('[data-waiting-mark]')
      return found.exists() ? found.attributes('aria-label') : undefined
    }
    expect(mark(`[data-feed-id="${account.feed('The Verge')}"]`)).toBe('Waiting to be sent')
    expect(mark(`[data-feed-id="${account.feed('Ars Technica')}"]`)).toBeUndefined()
    expect(mark(`[data-folder-id="${account.folder('Tech')}"]`)).toBe('Will be renamed')
    expect(mark(`[data-folder-id="${account.folder('Daily')}"]`)).toBeUndefined()
    // The spacing reaches the icon: a tooltip has no element of its own to carry it.
    const classes = (selector: string): string[] =>
      w.get(`${selector} [data-waiting-mark]`).classes()
    expect(classes(`[data-feed-id="${account.feed('The Verge')}"]`)).toContain('ms-auto')
    expect(classes(`[data-folder-id="${account.folder('Tech')}"]`)).toContain('ms-1.5')
  })

  it('marks an unfiled feed as well', async () => {
    const account = await openManagedAccount({ service: 'feedbin', library: { '': ['Loose'] } })
    await account.setEdits([feedEdit(account, 'Loose')])
    mountSidebar()
    const row = w.get(`[data-feed-id="${account.feed('Loose')}"]`)
    expect(row.find('[data-waiting-mark]').exists()).toBe(true)
  })
})

describe('the status line', () => {
  it('counts what waits, and shows it in Settings', async () => {
    const account = await openManagedAccount()
    account.setStatus({ waitingEdits: 2 })
    mountSidebar()
    expect(foot()).toMatch(/^Work · synced .+ · 2 changes waiting · Show$/)
    await w.get('[data-action="show-changes"]').trigger('click')
    const ui = useUiStore()
    expect([ui.view, ui.settingsSection, ui.feedsFilter]).toEqual(['settings', 'feeds', 'waiting'])
  })

  it('puts a refusal in place of what waits', async () => {
    const account = await openManagedAccount()
    account.setStatus({ waitingEdits: 2, refusedEdits: 1 })
    mountSidebar()
    expect(foot()).toContain('1 change couldn’t be made · Show')
    expect(foot()).not.toContain('waiting')
  })

  it('keeps the way to the sign-in, with the count as plain text', async () => {
    const account = await openManagedAccount()
    account.setStatus({ phase: 'needs-sign-in', waitingEdits: 1 })
    mountSidebar()
    expect(foot()).toContain('Account settings')
    expect(foot()).toContain('1 change waiting')
    expect(w.find('[data-action="show-changes"]').exists()).toBe(false)
  })

  it('only says syncing while a sync runs', async () => {
    const account = await openManagedAccount()
    account.setStatus({ phase: 'syncing', waitingEdits: 2, refusedEdits: 1 })
    mountSidebar()
    expect(foot()).toBe('Work · syncing…')
  })
})

describe('the announcement of refusals', () => {
  it('gives the number of new ones once, when the sync ends', async () => {
    const account = await openManagedAccount()
    account.setStatus({ refusedEdits: 1 })
    mountSidebar()
    expect(announced()).toBe('')
    account.setStatus({ phase: 'syncing' })
    await flushPromises()
    account.setStatus({ refusedEdits: 2 })
    await flushPromises()
    account.setStatus({ refusedEdits: 3 })
    await flushPromises()
    expect(announced()).toBe('')
    account.setStatus({ phase: 'synced' })
    await flushPromises()
    expect(announced()).toBe('2 changes couldn’t be made')
    account.setStatus({ phase: 'syncing' })
    await flushPromises()
    account.setStatus({ phase: 'synced' })
    await flushPromises()
    expect(announced()).toBe('')
  })

  it('says nothing about refusals that were there when the account was opened', async () => {
    const account = await openManagedAccount()
    account.setStatus({ refusedEdits: 2 })
    useSettingsStore().state.account = 'local'
    mountSidebar()
    useSettingsStore().state.account = account.id
    await flushPromises()
    expect(announced()).toBe('')
  })
})

describe('what the account allows', () => {
  const newFolder = (): boolean => w.find('button[aria-label="New folder"]').exists()

  it('makes folders on their own only where the service has empty ones', async () => {
    await openManagedAccount()
    mountSidebar()
    expect(newFolder()).toBe(true)
    w.unmount()
    await openManagedAccount({ service: 'feedbin' })
    mountSidebar()
    expect(newFolder()).toBe(false)
  })

  it('waits for the first list before anything can be changed', async () => {
    const account = await openManagedAccount()
    account.setStatus({ canManage: false })
    mountSidebar()
    const add = w.get('[data-action="add-feed"]')
    expect(add.attributes('aria-disabled')).toBe('true')
    await add.trigger('click')
    expect(useUiStore().addFeedOpen).toBe(false)
    expect(newFolder()).toBe(false)
  })

  it('renames a synced folder on the service, never only here', async () => {
    const account = await openManagedAccount()
    account.edit.mockReturnValue(new Promise(() => {}))
    w = mount(Sidebar, { attachTo: document.body })
    await w.get('button[aria-label="Tech options"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const rename = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) =>
      i.textContent?.includes('Rename')
    )!
    rename.click()
    await flushPromises()
    const input = document.querySelector<HTMLInputElement>('#folder-name')!
    input.value = 'Gadgets'
    input.dispatchEvent(new Event('input'))
    await flushPromises()
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await vi.waitFor(() =>
      expect(account.edit).toHaveBeenCalledWith(account.id, [
        { kind: 'rename-folder', folderId: account.folder('Tech'), name: 'Gadgets' }
      ])
    )
    expect(useLibraryStore().folders.map((f) => f.name)).toContain('Tech')
  })

  it.each(['Rename', 'Delete folder'])(
    'goes back to the menu’s button when %s is cancelled',
    async (item) => {
      await openManagedAccount()
      w = mount(Sidebar, { attachTo: document.body })
      await w.get('button[aria-label="Tech options"]').trigger('keydown', { key: 'Enter' })
      await flushPromises()
      const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) =>
        i.textContent?.includes(item)
      )!
      found.click()
      await flushPromises()
      const cancel = [...document.querySelectorAll<HTMLElement>('[role$="dialog"] button')].find(
        (b) => b.textContent?.trim() === 'Cancel'
      )!
      cancel.click()
      await vi.waitFor(() =>
        expect(document.activeElement?.getAttribute('aria-label')).toBe('Tech options')
      )
    }
  )

  it('goes on to the folder that takes the place of a deleted one', async () => {
    const account = await openManagedAccount({
      library: { Alpha: ['One'], Beta: ['Two'], Gamma: ['Three'] }
    })
    account.edit.mockImplementation(async (_id, changes) => {
      await useLibraryStore().run((b) =>
        b.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: [account.folder('Beta')],
          upsertFeeds: [],
          deleteFeedIds: []
        })
      )
      return { kind: 'made', results: changes.map(() => ({ state: 'done' })) }
    })
    w = mount(Sidebar, { attachTo: document.body })
    await w.get('button[aria-label="Beta options"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const remove = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) =>
      i.textContent?.includes('Delete folder')
    )!
    remove.click()
    await flushPromises()
    document.querySelector<HTMLElement>('[role="alertdialog"] [data-action="confirm"]')!.click()
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute('data-folder-id')).toBe(account.folder('Gamma'))
    )
  })

  it('keeps the focus on the folder that was renamed', async () => {
    const account = await openManagedAccount()
    account.edit.mockImplementation(async (id, changes) => {
      await useLibraryStore().run((b) =>
        b.applyMetaChange({
          upsertFolders: [{ id: account.folder('Gadgets'), name: 'Gadgets', accountId: id }],
          deleteFolderIds: [account.folder('Tech')],
          upsertFeeds: [],
          deleteFeedIds: []
        })
      )
      return { kind: 'made', results: changes.map(() => ({ state: 'done' })) }
    })
    w = mount(Sidebar, { attachTo: document.body })
    await w.get('button[aria-label="Tech options"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const rename = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) =>
      i.textContent?.includes('Rename')
    )!
    rename.click()
    await flushPromises()
    const input = document.querySelector<HTMLInputElement>('#folder-name')!
    input.value = 'Gadgets'
    input.dispatchEvent(new Event('input'))
    await flushPromises()
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute('data-folder-id')).toBe(account.folder('Gadgets'))
    )
  })
})

describe('the account switcher', () => {
  async function options(): Promise<string> {
    w = mount(AccountSwitcher, { attachTo: document.body })
    await w.get('[data-account-switcher]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    return document.querySelector('[data-account-option="miniflux-1"]')?.textContent ?? ''
  }

  it('says how many changes an account refused, though it isn’t open', async () => {
    const account = await openManagedAccount()
    account.setStatus({ refusedEdits: 3 })
    useSettingsStore().state.account = 'local'
    expect(await options()).toContain('3 couldn’t be made')
  })

  it('asks for the sign-in first', async () => {
    const account = await openManagedAccount()
    account.setStatus({ refusedEdits: 3, phase: 'needs-sign-in' })
    const text = await options()
    expect(text).toContain('Needs sign-in')
    expect(text).not.toContain('couldn’t be made')
  })
})
