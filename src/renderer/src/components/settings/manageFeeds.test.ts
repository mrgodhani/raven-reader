import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'vue-sonner'
import type { ManagedEdit, ManageReply } from '@shared/sync/manage'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import {
  openManagedAccount,
  restoreServices,
  type AccountSetup,
  type ManagedAccount
} from '@/test/managedAccount'
import AccountsSettings from './AccountsSettings.vue'
import FeedsSettings from './FeedsSettings.vue'

vi.mock('vue-sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))

let w: VueWrapper
let account: ManagedAccount
afterEach(() => {
  w?.unmount()
  document.body.innerHTML = ''
  restoreServices()
  vi.clearAllMocks()
})

const base = { state: 'waiting', canUndo: true, undoAffects: 0 } as const
const feedEdit = (title: string, over = {}): ManagedEdit =>
  ({
    ...base,
    id: `edit-${title}`,
    subject: 'feed',
    change: 'edit',
    feedId: account.feed(title),
    url: 'https://a.example/feed',
    title,
    ...over
  }) as ManagedEdit
const folderEdit = (name: string, change: string, over = {}): ManagedEdit =>
  ({ ...base, id: `folder-${name}`, subject: 'folder', change, name, ...over }) as ManagedEdit
const refused = (edit: ManagedEdit, code: string): ManagedEdit =>
  ({ ...edit, state: 'refused', code, canUndo: false }) as ManagedEdit

async function open(
  edits: (account: ManagedAccount) => ManagedEdit[] = () => [],
  setup: AccountSetup = {}
): Promise<void> {
  account = await openManagedAccount(setup)
  await account.setEdits(edits(account))
  w = mount(FeedsSettings, { attachTo: document.body })
  await settle()
}
async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await flushPromises()
}
const $ = (selector: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(selector)
  if (!found) throw new Error(`Nothing matches ${selector}`)
  return found
}
const click = async (selector: string): Promise<void> => {
  $(selector).click()
  await settle()
}
const text = (): string => document.body.textContent ?? ''
const row = (key: string): string => `[data-feed-row="${key}"]`
const feedRow = (title: string): string => row(account.feed(title))
const has = (selector: string): boolean => document.querySelector(selector) !== null
const titles = (): string[] =>
  [...document.querySelectorAll('[data-feed-row] p.font-medium')].map((p) => p.textContent!.trim())
const confirm = (): Promise<void> => click('[role="alertdialog"] [data-action="confirm"]')
const focused = (): string | undefined => (document.activeElement as HTMLElement)?.dataset.action
const isFilterFocused = (): boolean => document.activeElement === $('input[type="search"]')
async function choose(trigger: HTMLElement, label: string): Promise<void> {
  trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await flushPromises()
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) =>
    i.textContent?.includes(label)
  )
  if (!item) throw new Error(`No menu item ${label}`)
  item.click()
  await settle()
}
const rowMenu = (title: string, label: string): Promise<void> =>
  choose($(`button[aria-label="${title} actions"]`), label)

const send = async (): Promise<void> => {
  $('[role="dialog"] form').dispatchEvent(new Event('submit', { cancelable: true }))
  await settle()
}
/** Fills in the open folder dialog and sends it. */
async function nameFolder(name: string): Promise<void> {
  const input = $('#folder-name') as HTMLInputElement
  input.value = name
  input.dispatchEvent(new Event('input'))
  await flushPromises()
  await send()
}

/** Cancels the dialog that is open. */
async function cancel(): Promise<void> {
  const found = [...document.querySelectorAll<HTMLElement>('[role$="dialog"] button')].find(
    (b) => b.textContent?.trim() === 'Cancel'
  )
  if (!found) throw new Error('No dialog is open')
  found.click()
  await settle()
}

describe('the focus after a dialog that was opened from a menu', () => {
  it.each(['miniflux', 'local'])('goes back to the row’s menu (%s)', async (which) => {
    await open()
    let title = 'The Verge'
    if (which === 'local') {
      useSettingsStore().state.account = 'local'
      await settle()
      title = titles()[0]
    }
    const button = $(`button[aria-label="${title} actions"]`)
    await rowMenu(title, 'Edit')
    await cancel()
    expect(document.activeElement).toBe(button)
    await rowMenu(title, which === 'local' ? 'Delete' : 'Unsubscribe')
    await cancel()
    expect(document.activeElement).toBe(button)
    await rowMenu(title, 'Edit')
    await send()
    expect(document.activeElement).toBe(button)
  })

  it('goes back to Move to, or to the filter once that is gone', async () => {
    await open()
    await click(`[data-select-feed="${account.feed('The Verge')}"]`)
    const moveTo = (): HTMLElement =>
      [...$('[data-bulk-bar]').querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Move to')
      )!
    await choose(moveTo(), 'New folder')
    await cancel()
    expect(document.activeElement).toBe(moveTo())
    await choose(moveTo(), 'New folder')
    const library = useLibraryStore()
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.filter((f) => f.id !== account.feed('The Verge'))
    }
    await settle()
    await cancel()
    expect(isFilterFocused()).toBe(true)
  })
})

describe('rows of a synced account', () => {
  it('shows what waits, and leaves nothing but Undo for a feed that comes or goes', async () => {
    await open(
      () => [
        feedEdit('The Verge'),
        feedEdit('Ars Technica', { change: 'unsubscribe' }),
        feedEdit('New blog', {
          change: 'follow',
          feedId: undefined,
          url: 'https://new.example/feed',
          folder: { name: 'Daily' }
        })
      ],
      { hidden: ['Ars Technica'] }
    )
    expect($(feedRow('The Verge')).textContent).toContain('Waiting to be sent')
    expect(has(`${feedRow('The Verge')} [role="checkbox"]`)).toBe(true)
    const leaving = $(feedRow('Ars Technica'))
    expect(leaving.textContent).toContain('Will unsubscribe')
    const coming = $(row('edit-New blog'))
    expect(coming.textContent).toContain('Will be added')
    expect(coming.textContent).toContain('Daily')
    for (const it of [leaving, coming])
      expect([...it.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Undo'])
  })

  it('claims no folder for a feed that goes, and lists it last', async () => {
    await open(() => [feedEdit('Ars Technica', { change: 'unsubscribe' })])
    const library = useLibraryStore()
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.map((f) =>
        f.id === account.feed('Ars Technica') ? { ...f, folderId: null, hidden: true } : f
      )
    }
    await settle()
    expect($(feedRow('Ars Technica')).textContent).not.toContain('Unfiled')
    expect(titles().at(-1)).toBe('Ars Technica')
  })

  it('never offers the waiting rows to Select all', async () => {
    await open(() => [feedEdit('Ars Technica', { change: 'unsubscribe' })], {
      hidden: ['Ars Technica']
    })
    await click('[data-action="select-all"]')
    expect($('[data-bulk-bar]').textContent).toContain('2 selected')
    expect(has('[data-action="bulk-export"]')).toBe(false)
  })

  it('opens filtered to what waits, in both lists', async () => {
    account = await openManagedAccount()
    await account.setEdits([
      feedEdit('The Verge'),
      folderEdit('Tech', 'rename', { folderId: account.folder('Tech') })
    ])
    useUiStore().showChanges(account.id)
    w = mount(FeedsSettings, { attachTo: document.body })
    await settle()
    expect(titles()).toEqual(['The Verge'])
    const folders = [...document.querySelectorAll<HTMLElement>('[data-folder-row]')]
    expect(folders.map((f) => f.dataset.folderRow)).toEqual(['Tech'])
    await account.setEdits([])
    await settle()
    expect(titles()).toHaveLength(3)
  })

  it('says when the feeds haven’t been read yet, and offers nothing', async () => {
    await open()
    account.setStatus({ canManage: false })
    await settle()
    expect(has('[data-after-sync]')).toBe(true)
    expect(has('button[aria-label="The Verge actions"]')).toBe(false)
    expect(text()).toContain('3 feeds in')
    expect(text()).not.toContain('Select several')
  })

  it('says one thing about an account with no feeds, and only what is true', async () => {
    await open(() => [], { library: {} })
    expect(text()).toContain('You don’t follow any feeds yet.')
    expect(text()).not.toContain('isn’t connected')
    account.setStatus({ canManage: false })
    await settle()
    expect(text().split('after its next sync').length - 1).toBe(1)
    expect(text()).not.toContain('isn’t connected')
    expect(text()).not.toContain('You don’t follow any feeds yet.')
  })
})

describe('Undo', () => {
  it('takes a change back, and moves on to the next one', async () => {
    await open(() => [feedEdit('Ars Technica'), feedEdit('The Verge')])
    let left = [feedEdit('Ars Technica'), feedEdit('The Verge')]
    account.undoEdit.mockImplementation(async (_id, id) => {
      left = left.filter((e) => e.id !== id)
      await account.setEdits(left)
      return { ok: true }
    })
    await click(`${feedRow('Ars Technica')} [data-action="undo-edit"]`)
    expect(account.undoEdit).toHaveBeenCalledWith(account.id, 'edit-Ars Technica')
    expect(document.activeElement?.closest('[data-feed-row]')).toBe($(feedRow('The Verge')))
    await click(`${feedRow('The Verge')} [data-action="undo-edit"]`)
    expect(isFilterFocused()).toBe(true)
  })

  it('is off once the change was sent', async () => {
    await open(() => [feedEdit('The Verge', { state: 'not-confirmed', canUndo: false })])
    expect($(feedRow('The Verge')).textContent).toContain('Sent, not confirmed yet')
    expect($('[data-action="undo-edit"]').getAttribute('aria-disabled')).toBe('true')
    await click('[data-action="undo-edit"]')
    expect(account.undoEdit).not.toHaveBeenCalled()
  })

  it('says first how many other changes go with it', async () => {
    await open(() => [
      folderEdit('Tech', 'create', { folderId: account.folder('Tech'), undoAffects: 2 })
    ])
    await click('[data-action="undo-edit"]')
    expect(account.undoEdit).not.toHaveBeenCalled()
    expect(text()).toContain('2 other waiting changes use this folder')
    await confirm()
    expect(account.undoEdit).toHaveBeenCalledWith(account.id, 'folder-Tech')
  })
})

describe('unsubscribing', () => {
  it.each([
    ['miniflux', 'deleted from Miniflux too, including your favourites'],
    ['feedbin', 'Articles you starred stay on Feedbin.']
  ] as const)('says what happens to favourites on %s', async (service, words) => {
    await open(() => [], { service })
    await rowMenu('The Verge', 'Unsubscribe')
    expect(text()).toContain('Unsubscribe from The Verge?')
    expect(text()).toContain(words)
    await confirm()
    expect(account.edit).toHaveBeenCalledWith(account.id, [
      { kind: 'unsubscribe', feedId: account.feed('The Verge') }
    ])
  })

  it('moves the focus on when a waiting change settles, only from its Undo', async () => {
    const leaving = (): ManagedEdit => feedEdit('The Verge', { change: 'unsubscribe' })
    const settled = async (): Promise<void> => {
      const library = useLibraryStore()
      library.lib = {
        ...library.lib,
        feeds: library.lib.feeds.filter((f) => f.id !== account.feed('The Verge'))
      }
      await account.setEdits([])
      await settle()
    }
    await open(() => [leaving()], { hidden: ['The Verge'] })
    $('[data-action="undo-edit"]').focus()
    await settled()
    expect(document.activeElement).toBe($('button[aria-label="Ars Technica actions"]'))
    w.unmount()

    await open(() => [leaving()], { hidden: ['The Verge'] })
    const elsewhere = $('button[aria-label="kottke.org actions"]')
    elsewhere.focus()
    await settled()
    expect(document.activeElement).toBe(elsewhere)
  })

  it('keeps the focus on Undo while the dialog fades out', async () => {
    await open(() => [], { library: { Daily: ['kottke.org'] } })
    const real = window.getComputedStyle.bind(window)
    const styles = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = real(el, pseudo)
      const isClosing = (el as HTMLElement).dataset?.state === 'closed'
      return new Proxy(style, {
        get(target, key) {
          if (key === 'animationName') return isClosing ? 'exit' : 'none'
          const value = Reflect.get(target, key)
          return typeof value === 'function' ? value.bind(target) : value
        }
      })
    })
    account.edit.mockImplementation(async () => {
      const library = useLibraryStore()
      library.lib = {
        ...library.lib,
        feeds: library.lib.feeds.map((f) =>
          f.id === account.feed('kottke.org') ? { ...f, hidden: true } : f
        )
      }
      await account.setEdits([feedEdit('kottke.org', { change: 'unsubscribe' })])
      return { kind: 'made', results: [{ state: 'waiting', id: 'edit-kottke.org' }] }
    })
    await rowMenu('kottke.org', 'Unsubscribe')
    await confirm()
    const closing = [...document.querySelectorAll('[data-state="closed"]')].filter(
      (el) => el.matches('[role="alertdialog"]') || el.querySelector('[role="alertdialog"]')
    )
    expect(closing.length).toBeGreaterThan(0)
    for (const el of document.querySelectorAll('[data-state="closed"]')) {
      const end = Object.assign(new Event('animationend', { bubbles: true }), {
        animationName: 'exit'
      })
      el.dispatchEvent(end)
    }
    await settle()
    styles.mockRestore()
    expect(has('[role="alertdialog"]')).toBe(false)
    expect(focused()).toBe('undo-edit')
  })

  it('leaves the focus on the row’s Undo while it waits', async () => {
    await open()
    account.edit.mockImplementation(async () => {
      const library = useLibraryStore()
      await library.run((b) =>
        b.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: [],
          deleteFeedIds: [account.feed('The Verge')],
          upsertFeeds: []
        })
      )
      await library.run((b) =>
        b.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: [],
          deleteFeedIds: [],
          upsertFeeds: [{ ...library.feedsById.get(account.feed('The Verge'))!, hidden: true }]
        })
      )
      await account.setEdits([feedEdit('The Verge', { change: 'unsubscribe' })])
      return { kind: 'made', results: [{ state: 'waiting', id: 'edit-The Verge' }] }
    })
    await rowMenu('The Verge', 'Unsubscribe')
    await confirm()
    expect($(feedRow('The Verge')).textContent).toContain('Will unsubscribe')
    expect(focused()).toBe('undo-edit')
  })

  it('says why, when nothing was saved', async () => {
    await open()
    account.edit.mockResolvedValue({ kind: 'failed', why: 'save-failed' })
    await rowMenu('The Verge', 'Unsubscribe')
    await confirm()
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain('couldn’t save this change')
  })
})

describe('a selection', () => {
  const select = async (...names: string[]): Promise<void> => {
    for (const name of names) await click(`[data-select-feed="${account.feed(name)}"]`)
  }

  it('unsubscribes in one call, with one message, and ends at the filter', async () => {
    await open()
    account.edit.mockResolvedValue({
      kind: 'made',
      results: [{ state: 'done' }, { state: 'refused', id: 'x', code: 'sync-server' }]
    } as ManageReply)
    await select('The Verge', 'Ars Technica')
    await click('[data-action="bulk-delete"]')
    expect(text()).toContain('Unsubscribe from 2 feeds?')
    await confirm()
    expect(account.edit).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast).mock.calls[0]).toEqual([
      'Unsubscribed from 1 feed',
      expect.objectContaining({ description: '1 couldn’t be changed' })
    ])
    expect(isFilterFocused()).toBe(true)
  })

  it('moves to a folder that doesn’t exist yet', async () => {
    await open()
    await select('The Verge', 'kottke.org')
    const trigger = [...$('[data-bulk-bar]').querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Move to')
    )!
    await choose(trigger, 'New folder')
    const input = $('#folder-name') as HTMLInputElement
    input.value = 'Fresh'
    input.dispatchEvent(new Event('input'))
    await flushPromises()
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    expect(account.edit).toHaveBeenCalledWith(account.id, [
      { kind: 'edit-feed', feedId: account.feed('The Verge'), folder: { name: 'Fresh' } },
      { kind: 'edit-feed', feedId: account.feed('kottke.org'), folder: { name: 'Fresh' } }
    ])
    expect(has('[data-bulk-bar]')).toBe(false)
    expect(isFilterFocused()).toBe(true)
  })

  it('says so when the feeds to move went meanwhile', async () => {
    await open()
    await select('The Verge')
    const trigger = [...$('[data-bulk-bar]').querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Move to')
    )!
    await choose(trigger, 'New folder')
    const library = useLibraryStore()
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.filter((f) => f.id !== account.feed('The Verge'))
    }
    await settle()
    await nameFolder('Fresh')
    expect(account.edit).not.toHaveBeenCalled()
    expect($('#folder-error').textContent).toContain('isn’t there any more')
  })
})

describe('folders', () => {
  it('keeps one waiting to be deleted in the list, with only Undo', async () => {
    await open(() => [folderEdit('Old', 'delete')])
    const old = $('[data-folder-row="Old"]')
    expect(old.textContent).toContain('Will be deleted')
    expect(old.querySelectorAll('button')).toHaveLength(1)
  })

  it('keeps the focus on a folder that was renamed', async () => {
    await open()
    account.edit.mockImplementation(async (id, changes) => {
      const library = useLibraryStore()
      await library.run((b) =>
        b.applyMetaChange({
          upsertFolders: [{ id: account.folder('Gadgets'), name: 'Gadgets', accountId: id }],
          deleteFolderIds: [account.folder('Tech')],
          upsertFeeds: [],
          deleteFeedIds: []
        })
      )
      return { kind: 'made', results: changes.map(() => ({ state: 'done' })) }
    })
    const rename = $('[data-folder-row="Tech"] [data-action="rename-folder"]')
    rename.focus()
    rename.click()
    await settle()
    await nameFolder('Gadgets')
    expect(has('#folder-name')).toBe(false)
    expect(document.activeElement).toBe(
      $('[data-folder-row="Gadgets"] [data-action="rename-folder"]')
    )
  })

  it('goes on to the next folder when a deleted one leaves no Undo', async () => {
    await open()
    useSettingsStore().state.account = 'local'
    await settle()
    const names = (): string[] =>
      [...document.querySelectorAll<HTMLElement>('[data-folder-row]')].map(
        (r) => r.dataset.folderRow!
      )
    const before = names()
    expect(before.length).toBeGreaterThan(2)
    const remove = $(`[data-folder-row="${before[1]}"] [data-action="delete-folder"]`)
    remove.focus()
    remove.click()
    await settle()
    await confirm()
    expect(names()).toEqual(before.filter((_, i) => i !== 1))
    expect(document.activeElement).toBe(
      $(`[data-folder-row="${before[2]}"] [data-action="delete-folder"]`)
    )
  })

  it('stays on a deleted folder’s Undo, and goes on to the next once it is gone', async () => {
    await open(() => [], { library: { Alpha: ['One'], Beta: ['Two'], Gamma: ['Three'] } })
    account.edit.mockImplementation(async () => {
      const library = useLibraryStore()
      const two = library.feedsById.get(account.feed('Two'))!
      await library.run((b) =>
        b.applyMetaChange({
          upsertFolders: [],
          deleteFolderIds: [account.folder('Beta')],
          upsertFeeds: [{ ...two, folderId: account.folder('Alpha') }],
          deleteFeedIds: []
        })
      )
      await account.setEdits([folderEdit('Beta', 'delete')])
      return { kind: 'made', results: [{ state: 'waiting', id: 'folder-Beta' }] }
    })
    await click('[data-folder-row="Beta"] [data-action="delete-folder"]')
    await confirm()
    expect(document.activeElement).toBe($('[data-folder-row="Beta"] [data-action="undo-edit"]'))
    await account.setEdits([])
    await settle()
    expect(has('[data-folder-row="Beta"]')).toBe(false)
    expect(document.activeElement).toBe(
      $('[data-folder-row="Gamma"] [data-action="delete-folder"]')
    )
  })

  it('has nothing to do with a dialog opened after the one that was saved late', async () => {
    await open()
    let save = (): void => {}
    vi.spyOn(useLibraryStore(), 'flush').mockReturnValueOnce(
      new Promise((resolve) => (save = () => resolve()))
    )
    const rename = (name: string): HTMLElement =>
      $(`[data-folder-row="${name}"] [data-action="rename-folder"]`)
    rename('Tech').focus()
    rename('Tech').click()
    await settle()
    await nameFolder('Gadgets')
    await cancel()
    rename('Daily').focus()
    rename('Daily').click()
    await settle()
    save()
    await settle()
    expect(account.edit).toHaveBeenCalledTimes(1)
    expect(($('#folder-name') as HTMLInputElement).value).toBe('Daily')
    await cancel()
    expect(document.activeElement).toBe(rename('Daily'))
  })

  it('still says why a change wasn’t saved once its dialog is closed', async () => {
    await open()
    let fail = (): void => {}
    vi.spyOn(useSyncStore(), 'edit').mockReturnValue(
      new Promise((resolve) => (fail = () => resolve({ kind: 'failed', why: 'save-failed' })))
    )
    await click('[data-folder-row="Tech"] [data-action="rename-folder"]')
    await nameFolder('Gadgets')
    await cancel()
    fail()
    await settle()
    expect(toast.error).toHaveBeenCalledWith('Raven couldn’t save this change. Try again.')
  })

  it('says where feeds go when a folder is deleted, by the service’s rules', async () => {
    await open()
    expect(text()).toContain('you choose where its feeds go')
    w.unmount()
    await open(() => [], { service: 'feedbin' })
    expect(text()).toContain('feeds in no other folder become unfiled')
    w.unmount()
    await open(() => [], { service: 'freshrss' })
    expect(text()).toContain('move to the server’s default folder')
  })
})

describe('refused changes', () => {
  const many = (n: number): ManagedEdit[] =>
    Array.from({ length: n }, (_, i) =>
      refused(feedEdit('The Verge', { id: `r${i}`, newTitle: `V${i}` }), 'sync-not-applied')
    )

  it('lists each with its reason, five at first', async () => {
    await open(() => many(7))
    expect(document.querySelectorAll('[data-refused-edit]')).toHaveLength(5)
    expect($('[data-refused-edits]').textContent).toContain('7 changes couldn’t be made')
    expect($('[data-refused-edit]').textContent).toContain('Rename The Verge to V0')
    expect($('[data-refused-edit]').textContent).toContain('but didn’t make it')
    await click('[data-action="show-all-refused"]')
    expect(document.querySelectorAll('[data-refused-edit]')).toHaveLength(7)
    // The feed itself shows what the service has: nothing waits.
    expect(has(`${feedRow('The Verge')} [data-action="undo-edit"]`)).toBe(false)
  })

  it('discards one, or all from two', async () => {
    await open(() => many(3))
    let left = many(3)
    account.discardEdit.mockImplementation(async (_id, id) => {
      left = left.filter((e) => e.id !== id)
      await account.setEdits(left)
      return { ok: true }
    })
    await click('[data-action="discard-edit"]')
    expect(account.discardEdit.mock.calls.map(([, id]) => id)).toEqual(['r0'])
    expect(focused()).toBe('discard-edit')
    await click('[data-action="discard-all"]')
    expect(account.discardEdit.mock.calls.map(([, id]) => id)).toEqual(['r0', 'r1', 'r2'])
    expect(has('[data-refused-edits]')).toBe(false)
    expect(isFilterFocused()).toBe(true)
  })

  it('has no Discard all for one, and no Try again for FreshRSS’s default folder', async () => {
    await open(() => [refused(folderEdit('Tech', 'delete'), 'sync-folder-kept')], {
      service: 'freshrss'
    })
    expect(has('[data-action="discard-all"]')).toBe(false)
    expect(has('[data-action="retry-edit"]')).toBe(false)
    expect(has('[data-action="discard-edit"]')).toBe(true)
  })

  it('tries the same change again', async () => {
    await open(() => many(1))
    await click('[data-action="retry-edit"]')
    expect(account.retryEdit).toHaveBeenCalledWith(account.id, 'r0', undefined)
  })

  it('asks for another name when that one can’t work', async () => {
    await open(() => [
      refused(
        folderEdit('Tech', 'rename', { folderId: account.folder('Tech'), newName: 'Daily, 2' }),
        'sync-folder-name'
      )
    ])
    account.retryEdit.mockResolvedValueOnce({ kind: 'failed', why: 'needs-answer' })
    await click('[data-action="retry-edit"]')
    const input = $('#folder-name') as HTMLInputElement
    expect(input.value).toBe('Daily, 2')
    input.value = 'Gadgets'
    input.dispatchEvent(new Event('input'))
    await flushPromises()
    input.form!.dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    expect(account.retryEdit).toHaveBeenLastCalledWith(account.id, 'folder-Tech', {
      name: 'Gadgets'
    })
  })

  it('asks for another destination of a folder’s feeds', async () => {
    await open(() => [
      refused(
        folderEdit('Tech', 'delete', { folderId: account.folder('Tech') }),
        'sync-folder-kept'
      )
    ])
    account.retryEdit.mockResolvedValueOnce({ kind: 'failed', why: 'needs-answer' })
    await click('[data-action="retry-edit"]')
    expect(text()).toContain('Move its 2 feeds to')
    await confirm()
    expect(account.retryEdit).toHaveBeenLastCalledWith(account.id, 'folder-Tech', {
      to: { id: account.folder('Daily') }
    })
  })

  it('asks for another folder when the feed’s is gone', async () => {
    await open(() => [
      refused(feedEdit('The Verge', { folder: { name: 'Gone' } }), 'sync-folder-kept')
    ])
    expect($('[data-refused-edit]').textContent).toContain(
      'The folder is no longer on the service.'
    )
    account.retryEdit.mockResolvedValueOnce({ kind: 'failed', why: 'needs-answer' })
    await click('[data-action="retry-edit"]')
    expect(text()).toContain('Choose a folder')
  })

  it.each([
    ['a name', 'sync-folder-name', () => nameFolder('Gadgets')],
    ['a folder', 'sync-folder-kept', () => send()]
  ])('moves on to the next change once %s was given in a dialog', async (what, code, answer) => {
    const first = (): ManagedEdit =>
      what === 'a name'
        ? folderEdit('Tech', 'rename', { folderId: account.folder('Tech'), newName: 'a,b' })
        : feedEdit('The Verge', { folder: { name: 'Gone' } })
    const next = (): ManagedEdit =>
      refused(feedEdit('kottke.org', { newTitle: 'K' }), 'sync-not-applied')
    await open(() => [refused(first(), code), next()])
    account.retryEdit.mockResolvedValueOnce({ kind: 'failed', why: 'needs-answer' })
    $('[data-action="retry-edit"]').focus()
    await click('[data-action="retry-edit"]')
    account.retryEdit.mockImplementationOnce(async () => {
      await account.setEdits([next()])
      return { kind: 'made', results: [{ state: 'done' }] }
    })
    await answer()
    expect(document.querySelectorAll('[data-refused-edit]')).toHaveLength(1)
    expect(focused()).toBe('retry-edit')
  })

  it('leaves the focus on Try again when its dialog is cancelled', async () => {
    await open(() => [
      refused(feedEdit('The Verge', { folder: { name: 'Gone' } }), 'sync-folder-kept'),
      refused(feedEdit('kottke.org', { newTitle: 'K' }), 'sync-not-applied')
    ])
    account.retryEdit.mockResolvedValueOnce({ kind: 'failed', why: 'needs-answer' })
    const [button] = document.querySelectorAll<HTMLElement>('[data-action="retry-edit"]')
    button.focus()
    await click('[data-action="retry-edit"]')
    account.retryEdit.mockResolvedValueOnce({ kind: 'failed', why: 'save-failed' })
    await send()
    await cancel()
    expect(document.activeElement).toBe(button)
  })

  it('goes straight to the question when a feed’s folders changed', async () => {
    await open(
      () => [
        refused(
          feedEdit('The Verge', { folder: { id: account.folder('Daily'), name: 'Daily' } }),
          'sync-folders-changed'
        )
      ],
      { service: 'feedbin' }
    )
    await click('[data-action="retry-edit"]')
    expect(account.retryEdit).toHaveBeenCalledWith(account.id, 'edit-The Verge', {
      folder: { id: account.folder('Daily') }
    })
  })

  it('doesn’t name the folder again once that is gone', async () => {
    await open(
      () => [
        refused(
          feedEdit('The Verge', { folder: { id: account.folder('Gone'), name: 'Gone' } }),
          'sync-folders-changed'
        )
      ],
      { service: 'feedbin' }
    )
    await click('[data-action="retry-edit"]')
    expect(account.retryEdit).toHaveBeenCalledWith(account.id, 'edit-The Verge', undefined)
  })
})

describe('Settings › Accounts', () => {
  it('counts feed and folder changes on their own, and leads to them', async () => {
    account = await openManagedAccount()
    account.setStatus({ waitingEdits: 2, refusedEdits: 1, pending: 4 })
    useSettingsStore().state.account = 'local'
    w = mount(AccountsSettings, { attachTo: document.body })
    await settle()
    const item = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Work')
    )
    item?.click()
    await settle()
    expect($('[data-sync-edits]').textContent).toContain('1 feed or folder change couldn’t be made')
    expect($('[data-sync-edits]').textContent).toContain(
      '2 feed and folder changes waiting to be sent'
    )
    await click('[data-action="remove-account"]')
    expect($('[role="alertdialog"]').textContent).toContain('4 changes that haven’t been sent yet')
    expect($('[role="alertdialog"]').textContent).toContain(
      '3 feed and folder changes that haven’t'
    )
    await click('[data-action="show-edits"]')
    expect([useSettingsStore().state.account, useUiStore().settingsSection]).toEqual([
      account.id,
      'feeds'
    ])
  })
})
