import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'vue-sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useChanges } from '@/composables/useChanges'
import { useFolderQuestionStore } from '@/stores/folderQuestion'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { openManagedAccount, restoreServices } from '@/test/managedAccount'
import ChooseFolderDialog from './ChooseFolderDialog.vue'
import DeleteFolderDialog from './DeleteFolderDialog.vue'
import EditFeedDialog from './EditFeedDialog.vue'
import FolderDialog from './FolderDialog.vue'
import SeveralFoldersDialog from './SeveralFoldersDialog.vue'

vi.mock('vue-sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  restoreServices()
  vi.clearAllMocks()
})

const mounted: VueWrapper[] = []
async function open(dialog: Component, props: Record<string, unknown>): Promise<VueWrapper> {
  const host = defineComponent({
    props: { open: Boolean },
    emits: ['update:open'],
    setup: (own, { emit }) => {
      return () =>
        h(TooltipProvider, () =>
          h(dialog, {
            ...props,
            open: own.open,
            'onUpdate:open': (v: boolean) => emit('update:open', v)
          })
        )
    }
  })
  const w: VueWrapper = mount(host as Component, {
    attachTo: document.body,
    props: { open: false, 'onUpdate:open': (v: boolean) => void w.setProps({ open: v }) }
  })
  mounted.push(w)
  await w.setProps({ open: true })
  await flushPromises()
  return w
}
const $ = <T extends HTMLElement>(selector: string): T => {
  const found = document.querySelector<T>(selector)
  if (!found) throw new Error(`Nothing matches ${selector}`)
  return found
}
const text = (): string => document.body.textContent ?? ''
const isOpen = (w: VueWrapper): boolean => (w.props() as { open: boolean }).open
async function type(selector: string, value: string): Promise<void> {
  const input = $<HTMLInputElement>(selector)
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}
async function click(selector: string): Promise<void> {
  $(selector).click()
  await settle()
}
/** The store waits one task after main's answer, to tell a saved change from a refused one. */
async function settle(): Promise<void> {
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}
async function submit(): Promise<void> {
  $('form').dispatchEvent(new Event('submit', { cancelable: true }))
  await settle()
}
async function pick(trigger: string, label: string): Promise<void> {
  $(trigger).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await flushPromises()
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (o) => o.textContent?.trim() === label
  )
  if (!option) throw new Error(`No option ${label}`)
  option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await flushPromises()
}

describe('FolderDialog', () => {
  it('makes a folder on the service, and closes before it answers', async () => {
    const account = await openManagedAccount()
    account.edit.mockReturnValue(new Promise(() => {}))
    const w = await open(FolderDialog, {})
    await type('#folder-name', '  Podcasts ')
    await submit()
    expect(account.edit).toHaveBeenCalledWith(account.id, [
      { kind: 'new-folder', name: 'Podcasts' }
    ])
    expect(isOpen(w)).toBe(false)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('stays open and says why a name can’t be used', async () => {
    const account = await openManagedAccount({ service: 'feedbin' })
    account.edit.mockResolvedValue({ kind: 'failed', why: 'name-comma' })
    const w = await open(FolderDialog, { folderId: account.folder('Tech') })
    expect($<HTMLInputElement>('#folder-name').value).toBe('Tech')
    await type('#folder-name', 'Tech, science')
    await submit()
    expect(isOpen(w)).toBe(true)
    expect($('#folder-error').textContent).toContain(
      'Folder names on Feedbin can’t contain commas.'
    )
  })

  it('still makes and renames Local’s folders itself', async () => {
    const account = await openManagedAccount()
    useSettingsStore().state.account = 'local'
    const w = await open(FolderDialog, {})
    await type('#folder-name', 'Fresh')
    await submit()
    expect(isOpen(w)).toBe(false)
    expect(useLibraryStore().folders.map((f) => f.name)).toContain('Fresh')
    expect(toast.success).toHaveBeenCalledWith('Created Fresh')
    expect(account.edit).not.toHaveBeenCalled()
  })

  it('hands the name on when it is for something else', async () => {
    await openManagedAccount()
    const save = vi.fn(async () => 'saved' as const)
    await open(FolderDialog, { submit: save })
    await type('#folder-name', 'Fresh')
    await submit()
    expect(save).toHaveBeenCalledWith('Fresh')
  })
})

describe('DeleteFolderDialog', () => {
  it('asks where a Miniflux folder’s feeds go, starting from the first other folder', async () => {
    const account = await openManagedAccount()
    const w = await open(DeleteFolderDialog, { folderId: account.folder('Tech') })
    expect(text()).toContain('Move its 2 feeds to')
    expect($('[data-action="confirm"]').textContent).toContain('Move feeds and delete')
    await click('[data-action="confirm"]')
    expect(account.edit).toHaveBeenCalledWith(account.id, [
      {
        kind: 'delete-folder',
        folderId: account.folder('Tech'),
        to: { id: account.folder('Daily') }
      }
    ])
    expect(isOpen(w)).toBe(false)
  })

  it('asks nothing for an empty folder, until the service turns out to have feeds in it', async () => {
    const account = await openManagedAccount({ library: { Daily: ['A'], Empty: [] } })
    const w = await open(DeleteFolderDialog, { folderId: account.folder('Empty') })
    expect(document.querySelector('#delete-folder-to')).toBeNull()
    expect($('[data-action="confirm"]').textContent).toContain('Delete folder')
    account.edit.mockResolvedValueOnce({ kind: 'failed', why: 'needs-folder' })
    await click('[data-action="confirm"]')
    expect(isOpen(w)).toBe(true)
    expect(document.querySelector('#delete-folder-to')).not.toBeNull()
    await click('[data-action="confirm"]')
    expect(account.edit.mock.lastCall?.[1]).toEqual([
      {
        kind: 'delete-folder',
        folderId: account.folder('Empty'),
        to: { id: account.folder('Daily') }
      }
    ])
  })

  it('doesn’t delete the only folder', async () => {
    const account = await openManagedAccount({ library: { All: ['A'] } })
    await open(DeleteFolderDialog, { folderId: account.folder('All') })
    expect($('[data-action="confirm"]').getAttribute('aria-disabled')).toBe('true')
    await click('[data-action="confirm"]')
    expect(account.edit).not.toHaveBeenCalled()
  })

  it.each([
    ['feedbin', 'become unfiled'],
    ['freshrss', 'the server’s default folder']
  ] as const)('says where the feeds of a %s folder go', async (service, words) => {
    const account = await openManagedAccount({ service })
    await open(DeleteFolderDialog, { folderId: account.folder('Tech') })
    expect(text()).toContain(words)
    await click('[data-action="confirm"]')
    expect(account.edit).toHaveBeenCalledWith(account.id, [
      { kind: 'delete-folder', folderId: account.folder('Tech') }
    ])
  })
})

describe('EditFeedDialog on a synced account', () => {
  it('shows the address without letting it be changed, and sends only what changed', async () => {
    const account = await openManagedAccount()
    const w = await open(EditFeedDialog, { feedId: account.feed('The Verge') })
    expect($<HTMLInputElement>('#edit-url').readOnly).toBe(true)
    await type('#edit-title', 'Verge')
    await submit()
    expect(account.edit).toHaveBeenCalledWith(account.id, [
      { kind: 'edit-feed', feedId: account.feed('The Verge'), title: 'Verge' }
    ])
    expect(isOpen(w)).toBe(false)
  })

  it.each([
    ['name', { title: 'Verge' }],
    ['folder', { folder: { id: 'miniflux-1:d:News' } }]
  ])('sends only a new %s though another app changed both meanwhile', async (what, sent) => {
    const account = await openManagedAccount({
      library: { Daily: ['kottke.org'], News: [], Tech: ['The Verge'] }
    })
    const library = useLibraryStore()
    await open(EditFeedDialog, { feedId: account.feed('The Verge') })
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.map((f) =>
        f.id === account.feed('The Verge')
          ? { ...f, title: 'Verge elsewhere', folderId: account.folder('Daily') }
          : f
      )
    }
    await flushPromises()
    if (what === 'name') await type('#edit-title', 'Verge')
    else await pick('[data-folder-select]', 'News')
    await submit()
    expect(account.edit.mock.lastCall?.[1]).toEqual([
      { kind: 'edit-feed', feedId: account.feed('The Verge'), ...sent }
    ])
  })

  it('says so when the feed went while it was open', async () => {
    const account = await openManagedAccount()
    const library = useLibraryStore()
    const w = await open(EditFeedDialog, { feedId: account.feed('The Verge') })
    library.lib = {
      ...library.lib,
      feeds: library.lib.feeds.filter((f) => f.id !== account.feed('The Verge'))
    }
    await type('#edit-title', 'Verge')
    await submit()
    expect($('[role="dialog"] [role="alert"]').textContent).toContain('isn’t there any more')
    expect([isOpen(w), account.edit.mock.calls.length]).toEqual([true, 0])
  })

  it('uses a new folder’s name that was typed but not confirmed', async () => {
    const account = await openManagedAccount()
    const w = await open(EditFeedDialog, { feedId: account.feed('The Verge') })
    await click('[data-action="new-folder"]')
    await type('#new-folder-name', 'daily')
    await submit()
    expect($('#new-folder-error').textContent).toContain('already have a folder')
    expect([isOpen(w), account.edit.mock.calls.length]).toEqual([true, 0])
    expect(document.activeElement).toBe($('#new-folder-name'))
    await type('#new-folder-name', 'Gadgets')
    await submit()
    expect(account.edit.mock.lastCall?.[1]).toEqual([
      { kind: 'edit-feed', feedId: account.feed('The Verge'), folder: { name: 'Gadgets' } }
    ])
  })

  it('takes a new folder left without a name as not wanted', async () => {
    const account = await openManagedAccount()
    const w = await open(EditFeedDialog, { feedId: account.feed('The Verge') })
    await click('[data-action="new-folder"]')
    await type('#edit-title', 'Verge')
    await submit()
    expect(isOpen(w)).toBe(false)
    expect(account.edit.mock.lastCall?.[1]).toEqual([
      { kind: 'edit-feed', feedId: account.feed('The Verge'), title: 'Verge' }
    ])
  })

  it('makes and uses a typed folder in Local too', async () => {
    await openManagedAccount()
    useSettingsStore().state.account = 'local'
    const library = useLibraryStore()
    const { id } = library.view.feeds[0]
    await open(EditFeedDialog, { feedId: id })
    await click('[data-action="new-folder"]')
    await type('#new-folder-name', 'Gadgets')
    await submit()
    const made = library.folders.find((f) => f.name === 'Gadgets')
    expect(made).toBeDefined()
    expect(library.feedsById.get(id)?.folderId).toBe(made?.id)
  })

  it('sends nothing when nothing changed, or without a name', async () => {
    const account = await openManagedAccount()
    const w = await open(EditFeedDialog, { feedId: account.feed('The Verge') })
    await type('#edit-title', ' ')
    await submit()
    expect(text()).toContain('Give the feed a name.')
    await type('#edit-title', 'The Verge')
    await submit()
    expect(isOpen(w)).toBe(false)
    expect(account.edit).not.toHaveBeenCalled()
  })

  it('keeps a new folder’s name for the change, and refuses one that is taken', async () => {
    const account = await openManagedAccount()
    await open(EditFeedDialog, { feedId: account.feed('The Verge') })
    await click('[data-action="new-folder"]')
    await type('#new-folder-name', 'daily')
    await click('[data-action="create-folder"]')
    expect($('#new-folder-error').textContent).toContain('already have a folder')
    await type('#new-folder-name', 'Gadgets')
    await click('[data-action="create-folder"]')
    expect($('[data-folder-select]').textContent).toContain('Gadgets')
    expect(account.edit).not.toHaveBeenCalled()
    await submit()
    expect(account.edit).toHaveBeenCalledWith(account.id, [
      { kind: 'edit-feed', feedId: account.feed('The Verge'), folder: { name: 'Gadgets' } }
    ])
  })

  it('offers Unfiled only where the service has it', async () => {
    const account = await openManagedAccount()
    await open(EditFeedDialog, { feedId: account.feed('The Verge') })
    await expect(pick('[data-folder-select]', 'Unfiled')).rejects.toThrow('No option')
    mounted.splice(0).forEach((w) => w.unmount())
    const feedbin = await openManagedAccount({ service: 'feedbin' })
    await open(EditFeedDialog, { feedId: feedbin.feed('The Verge') })
    await pick('[data-folder-select]', 'Unfiled')
    await submit()
    expect(feedbin.edit.mock.lastCall?.[1]).toEqual([
      { kind: 'edit-feed', feedId: feedbin.feed('The Verge'), folder: null }
    ])
  })
})

describe('SeveralFoldersDialog', () => {
  async function move(feeds: Record<string, string[]>) {
    const account = await openManagedAccount({ service: 'feedbin' })
    const asked = Object.entries(feeds).map(([title, folders]) => ({
      feedId: account.feed(title),
      folders
    }))
    account.edit.mockResolvedValueOnce({ kind: 'ask-folders', feeds: asked })
    const w = mount(SeveralFoldersDialog, { attachTo: document.body })
    mounted.push(w)
    const changes = Object.keys(feeds).map((title) => ({
      kind: 'edit-feed' as const,
      feedId: account.feed(title),
      folder: { id: account.folder('Daily') }
    }))
    const outcome = useChanges().change({ kind: 'move', folder: 'Daily' }, changes)
    await vi.waitFor(() => expect(useFolderQuestionStore().open).not.toBeNull())
    await flushPromises()
    return { account, changes, outcome }
  }

  it('names the feed and its folders, and sends the move once the reader agrees', async () => {
    const { account, changes, outcome } = await move({ 'The Verge': ['Design', 'Reading'] })
    expect(text()).toContain('Take The Verge out of its other folders?')
    expect(text()).toContain('The Verge is also in Design and Reading on Feedbin.')
    expect($('[data-action="confirm"]').textContent).toContain('Move to Daily')
    await click('[data-action="confirm"]')
    expect(await outcome).toBe('saved')
    expect(account.edit.mock.lastCall?.[1]).toEqual([
      { ...changes[0], leaves: ['Design', 'Reading'] }
    ])
  })

  it('asks once for a whole selection', async () => {
    const { account, changes, outcome } = await move({
      'The Verge': ['Design'],
      'Ars Technica': ['Design', 'Science']
    })
    expect(text()).toContain(
      '2 of these feeds are also in other folders on Feedbin: Design and Science.'
    )
    await click('[data-action="confirm"]')
    expect(await outcome).toBe('saved')
    expect(account.edit.mock.lastCall?.[1]).toEqual([
      { ...changes[0], leaves: ['Design'] },
      { ...changes[1], leaves: ['Design', 'Science'] }
    ])
  })

  it('sends nothing when the reader says no', async () => {
    const { account, outcome } = await move({ 'The Verge': ['Design'] })
    const cancel = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')
    cancel?.click()
    expect(await outcome).toBe('cancelled')
    expect(account.edit).toHaveBeenCalledTimes(1)
  })

  it('asks again when the feed is in yet another folder by then', async () => {
    const { account, changes, outcome } = await move({ 'The Verge': ['Design'] })
    account.edit.mockResolvedValueOnce({
      kind: 'ask-folders',
      feeds: [{ feedId: account.feed('The Verge'), folders: ['Science'] }]
    })
    await click('[data-action="confirm"]')
    await vi.waitFor(() => expect(useFolderQuestionStore().open?.folders).toEqual(['Science']))
    await click('[data-action="confirm"]')
    expect(await outcome).toBe('saved')
    expect(account.edit.mock.lastCall?.[1]).toEqual([
      { ...changes[0], leaves: ['Design', 'Science'] }
    ])
  })
})

describe('ChooseFolderDialog', () => {
  it('tries again with the chosen folder, and says why that can’t work either', async () => {
    const account = await openManagedAccount()
    const save = vi.fn(async (): Promise<'saved' | 'not-found'> => 'not-found')
    const w = await open(ChooseFolderDialog, { submit: save })
    await pick('[data-folder-select]', 'Tech')
    await submit()
    expect(save).toHaveBeenCalledWith({ id: account.folder('Tech') })
    expect(text()).toContain('isn’t there any more')
    save.mockResolvedValue('saved')
    await submit()
    expect(isOpen(w)).toBe(false)
  })
})

describe('ChooseFolderDialog', () => {
  it('sends a new folder’s name that was typed but not confirmed', async () => {
    await openManagedAccount()
    const send = vi.fn(async () => 'saved' as const)
    const w = await open(ChooseFolderDialog, { submit: send })
    await click('[data-action="new-folder"]')
    await type('#new-folder-name', 'Tech')
    await submit()
    expect(send).not.toHaveBeenCalled()
    await type('#new-folder-name', 'Gadgets')
    await submit()
    expect(send).toHaveBeenCalledWith({ name: 'Gadgets' })
    expect(isOpen(w)).toBe(false)
  })
})
