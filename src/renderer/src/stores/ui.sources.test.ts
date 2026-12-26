import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Feed, Folder } from '@shared/types'
import { folderNow } from '@/lib/manage'
import { openManagedAccount, restoreServices, type ManagedAccount } from '@/test/managedAccount'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

afterEach(restoreServices)

const folder = (id: string): Folder => ({ id, name: id })
const feed = (id: string, folderId: string | null): Feed => ({ id, folderId }) as Feed

describe('folderNow', () => {
  const before = { folders: [folder('a'), folder('b')], feeds: [feed('1', 'a'), feed('2', 'a')] }

  it('follows a folder to its new name, whoever renamed it, and back', () => {
    const now = { folders: [folder('c'), folder('b')], feeds: [feed('1', 'c'), feed('2', 'c')] }
    expect(folderNow(before, now, 'a')).toBe('c')
    expect(folderNow(now, before, 'c')).toBe('a')
    expect(folderNow(before, before, 'a')).toBe('a')
  })

  it('doesn’t take the folder its feeds were moved to for a new name', () => {
    const moved = { folders: [folder('b')], feeds: [feed('1', 'b'), feed('2', 'b')] }
    expect(folderNow(before, moved, 'a')).toBeNull()
    const unfiled = { folders: [folder('b')], feeds: [feed('1', null), feed('2', null)] }
    expect(folderNow(before, unfiled, 'a')).toBeNull()
    const partly = { folders: [folder('c')], feeds: [feed('1', 'c'), feed('2', null)] }
    expect(folderNow(before, partly, 'a')).toBeNull()
    const torn = { folders: [folder('c'), folder('d')], feeds: [feed('1', 'c'), feed('2', 'd')] }
    expect(folderNow(before, torn, 'a')).toBeNull()
  })

  it('follows a new name though a feed is shown in its other folder now', () => {
    const now = { folders: [folder('b'), folder('c')], feeds: [feed('1', 'c'), feed('2', 'b')] }
    expect(folderNow(before, now, 'a')).toBe('c')
  })

  it('follows an empty folder when one went and one came', () => {
    const empty = { folders: [folder('a')], feeds: [] }
    expect(folderNow(empty, { folders: [folder('c')], feeds: [] }, 'a')).toBe('c')
    expect(folderNow(empty, { folders: [], feeds: [] }, 'a')).toBeNull()
    expect(folderNow(empty, { folders: [folder('c')], feeds: [feed('1', 'c')] }, 'a')).toBeNull()
  })
})

describe('what is open when it goes', () => {
  let account: ManagedAccount
  let articleId: string
  const hide = (title: string): void => {
    const library = useLibraryStore()
    const id = account.feed(title)
    const feeds = library.lib.feeds.map((f) => (f.id === id ? { ...f, hidden: true as const } : f))
    library.lib = { ...library.lib, feeds }
  }

  beforeEach(async () => {
    account = await openManagedAccount()
    const library = useLibraryStore()
    const item = {
      guid: 'g',
      title: 'T',
      url: 'https://a.example/1',
      publishedAt: '2026-12-01T10:00:00Z',
      summary: '',
      contentHtml: ''
    }
    await library.run((b) => b.importItems(account.feed('The Verge'), [item]))
    articleId = (await library.newestIn({ kind: 'feed', id: account.feed('The Verge') }))!
    useUiStore()
  })

  it('goes to All articles when the open feed is unsubscribed', () => {
    const ui = useUiStore()
    ui.selectSource({ kind: 'feed', id: account.feed('The Verge') })
    hide('Ars Technica')
    expect(ui.source.kind).toBe('feed')
    ui.selectedId = articleId
    hide('The Verge')
    expect([ui.source, ui.selectedId]).toEqual([{ kind: 'all' }, null])
  })

  it('closes an article whose feed is unsubscribed while a folder is open', async () => {
    const ui = useUiStore()
    const library = useLibraryStore()
    ui.selectSource({ kind: 'folder', id: account.folder('Tech') })
    ui.selectedId = articleId
    hide('Ars Technica')
    await flushPromises()
    expect(ui.selectedId).toBe(articleId)
    // The library leaves out a hidden feed's articles, as it does one that is gone.
    const id = account.feed('The Verge')
    void library.run((b) =>
      b.applyMetaChange({
        upsertFolders: [],
        deleteFolderIds: [],
        upsertFeeds: [],
        deleteFeedIds: [id]
      })
    )
    hide('The Verge')
    await flushPromises()
    expect([ui.source, ui.selectedId]).toEqual([{ kind: 'all' }, null])
  })

  it('keeps the article when only its folder goes', () => {
    const ui = useUiStore()
    const library = useLibraryStore()
    ui.selectSource({ kind: 'folder', id: account.folder('Tech') })
    ui.selectedId = articleId
    library.lib = {
      folders: library.lib.folders.filter((f) => f.id !== account.folder('Tech')),
      feeds: library.lib.feeds.map((f) =>
        f.folderId === account.folder('Tech') ? { ...f, folderId: account.folder('Daily') } : f
      )
    }
    expect([ui.source, ui.selectedId]).toEqual([{ kind: 'all' }, articleId])
  })

  it('stays in a folder that is renamed', () => {
    const ui = useUiStore()
    const library = useLibraryStore()
    ui.selectSource({ kind: 'folder', id: account.folder('Tech') })
    const id = account.folder('Gadgets')
    library.lib = {
      folders: library.lib.folders.map((f) =>
        f.id === account.folder('Tech') ? { ...f, id, name: 'Gadgets' } : f
      ),
      feeds: library.lib.feeds.map((f) =>
        f.folderId === account.folder('Tech') ? { ...f, folderId: id } : f
      )
    }
    expect(ui.source).toEqual({ kind: 'folder', id })
  })

  it('leaves the reader where they are when another account’s feed goes', () => {
    const ui = useUiStore()
    useSettingsStore().state.account = 'local'
    ui.selectSource({ kind: 'today' })
    hide('The Verge')
    expect(ui.source).toEqual({ kind: 'today' })
  })
})
