import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'vue-sonner'
import type { ManagedEdit, ManageReply, ManageResult } from '@shared/sync/manage'
import type { FetchResult } from '@shared/types'
import { ATOM, RSS } from '@/lib/__fixtures__/feeds'
import { setBridge } from '@/lib/bridge/port'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import {
  openManagedAccount,
  restoreServices,
  type AccountSetup,
  type ManagedAccount
} from '@/test/managedAccount'
import AddFeedDialog from './AddFeedDialog.vue'

vi.mock('vue-sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))

const NEWS = 'https://vox.example/rss/index.xml'
const BLOG = 'https://vox.example/rss/politics.xml'
const page = (href: string, type: string): string =>
  `<link rel="alternate" type="application/${type}+xml" href="${href}">`
const routes: Record<string, { body: string; type: string }> = {
  'https://vox.example/': {
    body: `<html><head><title>Vox</title>${page('/rss/index.xml', 'rss')}${page('/rss/politics.xml', 'atom')}</head></html>`,
    type: 'text/html'
  },
  [NEWS]: { body: RSS, type: 'application/rss+xml' },
  [BLOG]: { body: ATOM, type: 'application/atom+xml' },
  'https://vox.example/json/feed': { body: RSS, type: 'application/rss+xml' }
}

let w: VueWrapper
let account: ManagedAccount

beforeEach(() => {
  setBridge({
    net: {
      fetchText: async (url: string): Promise<FetchResult> => {
        const r = routes[url]
        return { ok: true, status: 200, url, contentType: r.type, body: r.body }
      }
    }
  })
})
afterEach(() => {
  w?.unmount()
  document.body.innerHTML = ''
  restoreServices()
  vi.useRealTimers()
  vi.clearAllMocks()
})

const $ = <T extends HTMLElement>(selector: string): T | null => document.querySelector<T>(selector)
const text = (): string => document.body.textContent ?? ''
const subscribe = (): HTMLButtonElement => $<HTMLButtonElement>('[data-action="subscribe"]')!

/** Opens Add feed on a synced account, with the feeds of `address` found. */
async function find(setup: AccountSetup = {}, address = NEWS): Promise<void> {
  account = await openManagedAccount(setup)
  const ui = useUiStore()
  ui.addFeedPrefill = address
  ui.addFeedOpen = true
  w = mount(AddFeedDialog, { attachTo: document.body })
  await vi.waitFor(() => expect($('[data-step="choose"]')).not.toBeNull())
}
/** Main's answer, given when the test says so. */
function answerLater(): (...results: ManageResult[]) => Promise<void> {
  let give: (reply: ManageReply) => void = () => {}
  account.edit.mockReturnValue(new Promise((resolve) => (give = resolve)))
  return async (...results) => {
    give({ kind: 'made', results })
    await settle()
  }
}
async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await flushPromises()
}
const follow = (over: Partial<ManagedEdit> = {}): ManagedEdit =>
  ({
    id: 'e1',
    state: 'refused',
    code: 'sync-feed-refused',
    canUndo: false,
    undoAffects: 0,
    subject: 'feed',
    change: 'follow',
    url: NEWS,
    title: 'Example News',
    ...over
  }) as ManagedEdit

/** Types a new folder's name, without confirming it. */
async function nameFolder(name: string): Promise<void> {
  $('[data-action="new-folder"]')!.click()
  await flushPromises()
  const input = $<HTMLInputElement>('#new-folder-name')!
  input.value = name
  input.dispatchEvent(new Event('input'))
  await flushPromises()
}

describe('where the feed goes', () => {
  it('names the account, and starts from the open folder', async () => {
    account = await openManagedAccount()
    await find()
    expect($('[data-add-to-account]')?.textContent).toContain('Work')
    // Miniflux has no Unfiled: the first folder is chosen.
    expect($('[data-folder-select]')?.textContent).toContain('Daily')
    w.unmount()
    useUiStore().selectSource({ kind: 'folder', id: account.folder('Tech') })
    w = mount(AddFeedDialog, { attachTo: document.body })
    await flushPromises()
    useUiStore().addFeedOpen = false
    await flushPromises()
    useUiStore().addFeedPrefill = NEWS
    useUiStore().addFeedOpen = true
    await vi.waitFor(() => expect($('[data-folder-select]')?.textContent).toContain('Tech'))
  })

  it('asks for a folder’s name on a Miniflux account that has none', async () => {
    await find({ library: {} })
    expect($('[data-folder-select]')).toBeNull()
    expect(subscribe().disabled).toBe(true)
    const input = $<HTMLInputElement>('#new-folder-name')!
    input.value = 'News'
    input.dispatchEvent(new Event('input'))
    await flushPromises()
    subscribe().click()
    await settle()
    expect(account.edit).toHaveBeenCalledWith(account.id, [
      { kind: 'follow', url: NEWS, folder: { name: 'News' } }
    ])
  })

  it('uses a new folder’s name that was typed but not confirmed', async () => {
    await find()
    await nameFolder('Gadgets')
    subscribe().click()
    await settle()
    expect(account.edit).toHaveBeenCalledWith(account.id, [
      { kind: 'follow', url: NEWS, folder: { name: 'Gadgets' } }
    ])
  })

  it('sends nothing while that name can’t be used', async () => {
    await find()
    await nameFolder('Tech')
    subscribe().click()
    await settle()
    expect(account.edit).not.toHaveBeenCalled()
    expect($('#new-folder-error')?.textContent).toContain('already have a folder')
  })

  it('leaves it to a FreshRSS server that shows no folders', async () => {
    await find({ service: 'freshrss', library: {} })
    expect($('[data-folder-select]')?.textContent).toContain('Default folder on the server')
    subscribe().click()
    await settle()
    expect(account.edit).toHaveBeenCalledWith(account.id, [{ kind: 'follow', url: NEWS }])
  })

  it('counts feeds followed in this account, or waiting to be, but not in another', async () => {
    await find({ service: 'feedbin' })
    expect(subscribe().disabled).toBe(false)
    await account.setEdits([
      follow({ state: 'waiting', url: 'http://www.vox.example/rss/index.xml' })
    ])
    await flushPromises()
    expect(subscribe().disabled).toBe(true)
    expect(text()).toContain('Already following')
  })
})

describe('while the service works', () => {
  it('stays open and says so, then opens the feed', async () => {
    await find()
    const answer = answerLater()
    subscribe().click()
    await settle()
    expect(subscribe().textContent).toContain('Adding…')
    expect(useUiStore().addFeedOpen).toBe(true)
    subscribe().click()
    await settle()
    expect(account.edit).toHaveBeenCalledTimes(1)
    await answer({ state: 'done', feedId: account.feed('The Verge') })
    expect(useUiStore().addFeedOpen).toBe(false)
    expect(useUiStore().source).toEqual({ kind: 'feed', id: account.feed('The Verge') })
    expect(toast.success).toHaveBeenCalledWith('Following Example News', {})
  })

  it('never calls a feed followed, nor takes the focus, while it is being added', async () => {
    await find()
    const answer = answerLater()
    subscribe().focus()
    subscribe().click()
    await account.setEdits([follow({ state: 'waiting' })])
    await settle()
    expect(text()).not.toContain('Already following')
    expect($('[data-feed-option]')?.textContent).not.toContain('Following')
    expect([subscribe().disabled, subscribe().getAttribute('aria-disabled')]).toEqual([
      false,
      'true'
    ])
    expect(document.activeElement).toBe(subscribe())
    await account.setEdits([])
    await answer({ state: 'refused', id: 'e1', code: 'sync-feed-refused' })
    expect(document.activeElement).toBe(subscribe())
  })

  it('says nothing of an account that was removed meanwhile', async () => {
    await find()
    const answer = answerLater()
    subscribe().click()
    await settle()
    useUiStore().addFeedOpen = false
    await flushPromises()
    const settings = useSettingsStore()
    settings.state.account = 'local'
    settings.state.accounts = []
    await answer({ state: 'done', feedId: account.feed('The Verge') })
    expect([toast, toast.success, toast.error].map((f) => vi.mocked(f).mock.calls)).toEqual([
      [],
      [],
      []
    ])
  })

  it('judges the answer by the rules of the account it was for', async () => {
    await find({ service: 'freshrss' }, 'https://vox.example/json/feed')
    const answer = answerLater()
    subscribe().click()
    await settle()
    useUiStore().addFeedOpen = false
    useSettingsStore().state.account = 'local'
    await flushPromises()
    await answer({ state: 'done', feedId: 'x' })
    expect(toast.success).toHaveBeenCalledWith('Following Example News', {
      description: expect.stringContaining('FreshRSS hasn’t checked this feed yet.')
    })
  })

  it('says after eight seconds that it can be closed', async () => {
    await find()
    answerLater()
    vi.useFakeTimers()
    subscribe().click()
    await vi.advanceTimersByTimeAsync(7900)
    expect(text()).not.toContain('This is taking a while.')
    await vi.advanceTimersByTimeAsync(200)
    expect(text()).toContain('This is taking a while. You can close this; Raven carries on.')
  })

  it('carries on when the reader closes it: a message names the account, and nothing opens', async () => {
    await find()
    const answer = answerLater()
    subscribe().click()
    await settle()
    useUiStore().addFeedOpen = false
    await flushPromises()
    await answer({ state: 'done', feedId: account.feed('The Verge') })
    expect(useUiStore().source).toEqual({ kind: 'all' })
    expect(toast.success).toHaveBeenCalledWith('Following Example News', { description: 'Work' })
  })
})

describe('what the service answers', () => {
  it('shows why a feed was refused, and leaves no refused change behind', async () => {
    await find()
    const answer = answerLater()
    subscribe().click()
    await settle()
    await answer({ state: 'refused', id: 'e1', code: 'sync-feed-refused' })
    expect(useUiStore().addFeedOpen).toBe(true)
    expect(text()).toContain('The service couldn’t add this feed.')
    expect(account.discardEdit).toHaveBeenCalledWith(account.id, 'e1')
    expect(subscribe().textContent).toContain('Subscribe')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('says that the folder is gone, not that the service kept it', async () => {
    await find()
    const answer = answerLater()
    subscribe().click()
    await settle()
    await answer({ state: 'refused', id: 'e1', code: 'sync-folder-kept' })
    expect($('[data-feed-option]')?.textContent).toContain(
      'The folder is no longer on the service.'
    )
  })

  it('chooses the folder that was made though the feed was refused', async () => {
    await find()
    await nameFolder('Gadgets')
    const answer = answerLater()
    subscribe().click()
    await settle()
    const library = useLibraryStore()
    const made = { id: account.folder('Gadgets'), name: 'Gadgets', accountId: account.id }
    await library.run((b) =>
      b.applyMetaChange({
        upsertFolders: [made],
        deleteFolderIds: [],
        upsertFeeds: [],
        deleteFeedIds: []
      })
    )
    await answer({ state: 'refused', id: 'e1', code: 'sync-feed-refused' })
    expect($('[data-folder-select]')?.textContent).toContain('Gadgets')
    $('[data-folder-select]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    )
    await flushPromises()
    const listed = [...document.querySelectorAll('[role="option"]')].map((o) =>
      o.textContent?.trim()
    )
    expect(listed.filter((name) => name === 'Gadgets')).toHaveLength(1)
    subscribe().click()
    await settle()
    expect(account.edit.mock.lastCall?.[1]).toEqual([
      { kind: 'follow', url: NEWS, folder: { id: account.folder('Gadgets') } }
    ])
  })

  it('keeps a refusal listed when the dialog was closed before', async () => {
    await find()
    const answer = answerLater()
    subscribe().click()
    await settle()
    useUiStore().addFeedOpen = false
    await flushPromises()
    await answer({ state: 'refused', id: 'e1', code: 'sync-feed-refused' })
    expect(account.discardEdit).not.toHaveBeenCalled()
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe('Work didn’t make the change')
  })

  it('closes when the feed has to wait, and says why', async () => {
    await find()
    account.setStatus({ phase: 'failed', error: { code: 'network' } })
    const answer = answerLater()
    subscribe().click()
    await settle()
    await answer({ state: 'waiting', id: 'e1' })
    expect(useUiStore().addFeedOpen).toBe(false)
    expect(toast).toHaveBeenCalledWith(
      'Example News will be added',
      expect.objectContaining({ description: expect.stringContaining('can’t reach Work') })
    )
  })

  it('says where the feed is when it couldn’t be put in the chosen folder', async () => {
    await find()
    const answer = answerLater()
    subscribe().click()
    await settle()
    const feedId = account.feed('The Verge')
    await account.setEdits([follow({ feedId, folder: { name: 'Daily' } } as Partial<ManagedEdit>)])
    await answer({ state: 'refused', id: 'e1', code: 'sync-folder-name' })
    expect(useUiStore().source).toEqual({ kind: 'feed', id: feedId })
    expect(toast.success).toHaveBeenCalledWith('Following Example News', {
      description: 'It’s in Tech, because Work couldn’t put it in Daily.'
    })
    expect(account.discardEdit).not.toHaveBeenCalled()
  })

  it('says that FreshRSS hasn’t checked an address it takes for a JSON feed', async () => {
    await find({ service: 'freshrss' }, 'https://vox.example/json/feed')
    subscribe().click()
    await settle()
    expect(toast.success).toHaveBeenCalledWith('Following Example News', {
      description: expect.stringContaining('FreshRSS hasn’t checked this feed yet.')
    })
  })

  it('shows a refusal beside its feed, with the others marked as followed', async () => {
    await find({ service: 'feedbin' }, 'https://vox.example/')
    document.querySelectorAll<HTMLElement>('[data-feed-option] [role="checkbox"]')[1].click()
    await flushPromises()
    const answer = answerLater()
    subscribe().click()
    await settle()
    expect(account.edit.mock.calls[0][1]).toHaveLength(2)
    await answer(
      { state: 'done', feedId: 'x' },
      { state: 'refused', id: 'e2', code: 'sync-feed-refused' }
    )
    const [first, second] = document.querySelectorAll('[data-feed-option]')
    expect(first.textContent).not.toContain('couldn’t add')
    expect(second.textContent).toContain('The service couldn’t add this feed.')
    expect(account.discardEdit).toHaveBeenCalledWith(account.id, 'e2')
  })

  it('says that a feed waits though another was refused', async () => {
    await find({ service: 'feedbin' }, 'https://vox.example/')
    document.querySelectorAll<HTMLElement>('[data-feed-option] [role="checkbox"]')[1].click()
    await flushPromises()
    const names = [...document.querySelectorAll('[data-feed-option] p span:first-child')]
    const answer = answerLater()
    subscribe().click()
    await settle()
    await answer(
      { state: 'waiting', id: 'e1' },
      { state: 'refused', id: 'e2', code: 'sync-feed-refused' }
    )
    expect(useUiStore().addFeedOpen).toBe(true)
    expect(toast).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast).mock.calls[0][0]).toBe(`${names[0].textContent} will be added`)
  })

  it('shows under the folder why nothing was sent', async () => {
    await find()
    account.edit.mockResolvedValue({ kind: 'failed', why: 'name-taken-until-sent' })
    subscribe().click()
    await settle()
    expect($('#new-folder-error')?.textContent).toContain('Work still uses that name')
    expect(subscribe().getAttribute('aria-disabled')).toBeNull()
  })
})

it('still follows feeds itself in Local', async () => {
  account = await openManagedAccount()
  useSettingsStore().state.account = 'local'
  useUiStore().addFeedPrefill = NEWS
  useUiStore().addFeedOpen = true
  w = mount(AddFeedDialog, { attachTo: document.body })
  await vi.waitFor(() => expect($('[data-step="choose"]')).not.toBeNull())
  expect($('[data-folder-select]')?.textContent).toContain('Unfiled')
  subscribe().click()
  await settle()
  expect(account.edit).not.toHaveBeenCalled()
  expect(useUiStore().source.kind).toBe('feed')
})
