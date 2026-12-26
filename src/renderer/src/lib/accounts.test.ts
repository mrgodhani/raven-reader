import { describe, expect, it } from 'vitest'
import en from '@shared/i18n/catalogs/en.json'
import { createTranslator } from '@shared/i18n/translate'
import type { LibraryState, SyncAccount } from '@shared/types'
import {
  LOCAL_ACCOUNT,
  accountHost,
  accountName,
  accountSubtitleMessage,
  localize,
  defaultAccountName,
  accountOf,
  listAccounts,
  removeAccountData,
  scopeLibrary,
  withoutAccount
} from './accounts'

const miniflux: SyncAccount = {
  id: 'miniflux-1',
  service: 'miniflux',
  serverUrl: 'https://reader.example.com',
  username: '',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
}

function library(): LibraryState {
  return {
    version: 1,
    folders: [
      { id: 'f-local', name: 'Blogs' },
      { id: 'f-mini', name: 'Tech', accountId: 'miniflux-1' }
    ],
    feeds: [
      {
        id: 'a',
        title: 'Local feed',
        url: 'https://a.example/feed',
        siteUrl: 'https://a.example',
        folderId: 'f-local',
        color: '#2F5D8A',
        kind: 'article',
        status: 'ok'
      },
      {
        id: 'b',
        title: 'Synced feed',
        url: 'https://b.example/feed',
        siteUrl: 'https://b.example',
        folderId: 'f-mini',
        color: '#555555',
        kind: 'article',
        status: 'ok',
        accountId: 'miniflux-1'
      }
    ],
    articles: [
      {
        id: 'a1',
        feedId: 'a',
        title: 'Local article',
        url: 'https://a.example/1',
        publishedAt: '2026-11-29T09:00:00Z',
        summary: '',
        contentHtml: ''
      },
      {
        id: 'b1',
        feedId: 'b',
        title: 'Synced article',
        url: 'https://b.example/1',
        publishedAt: '2026-11-29T09:00:00Z',
        summary: '',
        contentHtml: ''
      }
    ],
    states: { a1: { read: true, favourite: false }, b1: { read: false, favourite: true } }
  }
}

describe('accounts', () => {
  it('treats anything without an account as Local, which is where existing libraries live', () => {
    expect(accountOf({})).toBe(LOCAL_ACCOUNT)
    expect(accountOf({ accountId: 'miniflux-1' })).toBe('miniflux-1')
  })

  it('lists Local first, then sync accounts in the order they were added', () => {
    const second = { ...miniflux, id: 'feedbin-1', service: 'feedbin' as const }
    expect(listAccounts([miniflux, second]).map((a) => a.id)).toEqual([
      LOCAL_ACCOUNT,
      'miniflux-1',
      'feedbin-1'
    ])
    expect(listAccounts([])[0]).toMatchObject({ id: LOCAL_ACCOUNT, name: 'Local', kind: 'local' })
  })

  it('names an account by the reader’s name for it, or by its service', () => {
    expect(accountName(miniflux)).toBe('Miniflux')
    expect(accountName({ ...miniflux, name: '  Work  ' })).toBe('Work')
    expect(accountName({ ...miniflux, name: '   ' })).toBe('Miniflux')
  })

  it('says where an account lives the way the reader knows it', () => {
    expect(accountHost(miniflux)).toBe('reader.example.com')
    expect(
      accountHost({ ...miniflux, service: 'feedbin', serverUrl: 'https://api.feedbin.com' })
    ).toBe('feedbin.com')
  })

  it('describes every account the same way everywhere, including who it signs in as', () => {
    const [local, mini] = listAccounts([miniflux])
    // The subtitle is a catalog message for Local and plain data for a sync account; shown in
    // English it reads exactly as before.
    const t = createTranslator({ locale: 'en', catalog: en, fallback: en })
    expect(localize(t, accountSubtitleMessage(local))).toBe('On this computer')
    expect(localize(t, accountSubtitleMessage(mini))).toBe('reader.example.com')
    const [, fb] = listAccounts([
      {
        ...miniflux,
        service: 'feedbin',
        serverUrl: 'https://api.feedbin.com',
        username: 'me@example.com'
      }
    ])
    expect(localize(t, accountSubtitleMessage(fb))).toBe('me@example.com · feedbin.com')
  })

  it('numbers a second account of a service so the two never look alike', () => {
    expect(defaultAccountName([], 'miniflux')).toBeUndefined()
    expect(defaultAccountName([miniflux], 'feedbin')).toBeUndefined()
    expect(defaultAccountName([miniflux], 'miniflux')).toBe('Miniflux 2')
    expect(
      defaultAccountName([miniflux, { ...miniflux, id: 'm2', name: 'Miniflux 2' }], 'miniflux')
    ).toBe('Miniflux 3')
    expect(defaultAccountName([{ ...miniflux, name: 'Work' }], 'miniflux')).toBeUndefined()
  })

  it('scopes the library to one account’s feeds and folders', () => {
    const local = scopeLibrary(library(), LOCAL_ACCOUNT)
    expect(local.feeds.map((f) => f.id)).toEqual(['a'])
    expect(local.folders.map((f) => f.id)).toEqual(['f-local'])
    const synced = scopeLibrary(library(), 'miniflux-1')
    expect(synced.feeds.map((f) => f.id)).toEqual(['b'])
    expect(synced.folders.map((f) => f.id)).toEqual(['f-mini'])
  })

  it('leaves out a feed whose unsubscribe waits', () => {
    const lib = library()
    lib.feeds[1].hidden = true
    expect(scopeLibrary(lib, 'miniflux-1').feeds).toEqual([])
  })

  it('removes an account’s feeds, folders, articles and reading state, and nothing else', () => {
    const after = removeAccountData(library(), 'miniflux-1')
    expect(after.feeds.map((f) => f.id)).toEqual(['a'])
    expect(after.folders.map((f) => f.id)).toEqual(['f-local'])
    expect(after.articles.map((a) => a.id)).toEqual(['a1'])
    expect(Object.keys(after.states)).toEqual(['a1'])
  })

  it('drops a sync account’s folders and feeds from the metadata, and never Local’s', () => {
    const meta = { folders: library().folders, feeds: library().feeds }
    const after = withoutAccount(meta, 'miniflux-1')
    expect(after.feeds.map((f) => f.id)).toEqual(['a'])
    expect(after.folders.map((f) => f.id)).toEqual(['f-local'])
    expect(withoutAccount(meta, LOCAL_ACCOUNT)).toBe(meta)
  })

  it('never removes the Local library', () => {
    const lib = library()
    expect(removeAccountData(lib, LOCAL_ACCOUNT)).toBe(lib)
  })
})
