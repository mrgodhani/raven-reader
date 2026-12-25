import { describe, expect, it } from 'vitest'
import {
  isNewFolder,
  listedFolder,
  newFolder,
  parseEdit,
  parseList,
  remoteFolderOf,
  type FeedEdit,
  type FolderEdit,
  type ServiceList
} from './types'

const tech = listedFolder('Tech')

describe('folder references', () => {
  it('tells a new folder from any name or id a service can use', () => {
    // A Feedbin folder's reference is its name, and a name can start with anything.
    for (const name of ['+1', '=1', '#1', '', 'new', 'ニュース'])
      expect([isNewFolder(listedFolder(name)), remoteFolderOf(listedFolder(name))]).toEqual([
        false,
        name
      ])
    expect(isNewFolder(newFolder('1'))).toBe(true)
    expect(remoteFolderOf(newFolder('1'))).toBeNull()
    expect(newFolder('1')).not.toBe(listedFolder('1'))
  })
})

describe('parseList', () => {
  const list: ServiceList = {
    feeds: [
      {
        remoteId: '1',
        title: 'A',
        url: 'https://a.example/feed',
        siteUrl: 'https://a.example',
        iconUrl: 'https://a.example/i.png',
        folders: [tech]
      },
      { remoteId: '2', title: 'B', url: 'https://b.example/feed', siteUrl: '', folders: [] }
    ],
    folders: [{ ref: tech, name: 'Tech' }]
  }

  it('gives back what was stored, and an empty list as an empty list', () => {
    expect(parseList(JSON.parse(JSON.stringify(list)))).toEqual(list)
    expect(parseList({ feeds: [], folders: [] })).toEqual({ feeds: [], folders: [] })
  })

  it('keeps only known fields', () => {
    const extra = { ...list, more: 1, feeds: [{ ...list.feeds[0], password: 'x' }] }
    expect(parseList(extra)).toEqual({ ...list, feeds: [list.feeds[0]] })
  })

  // A feed left out of the list would be deleted from the library, so a damaged list is no list.
  it.each([
    ['not an object', null],
    ['an array', []],
    ['no folders', { feeds: [] }],
    ['a feed without an address', { ...list, feeds: [{ ...list.feeds[0], url: undefined }] }],
    [
      'a feed in a folder that is no reference',
      { ...list, feeds: [{ ...list.feeds[0], folders: ['Tech'] }] }
    ],
    [
      'a feed in a new folder',
      { ...list, feeds: [{ ...list.feeds[0], folders: [newFolder('1')] }] }
    ],
    ['a folder without a name', { ...list, folders: [{ ref: tech }] }]
  ])('is null for %s', (_, value) => expect(parseList(value)).toBeNull())
})

describe('parseEdit', () => {
  const feed: FeedEdit = {
    id: 'e1',
    subject: 'feed',
    remoteId: '1',
    url: 'https://a.example/feed',
    wish: { kind: 'gone', before: { kind: 'edit', title: 'New', folder: null } },
    due: true,
    sent: { wish: { kind: 'edit', folder: tech }, status: 'unknown' },
    leaves: [tech],
    lost: true,
    tries: 1
  }
  const folder: FolderEdit = {
    id: 'e2',
    subject: 'folder',
    ref: newFolder('e2'),
    wish: { kind: 'name', name: 'News' },
    due: false,
    sent: { wish: { kind: 'name', name: 'News' }, status: 'sending', by: 'e1' },
    refused: 'sync-folder-exists',
    lostNames: { [listedFolder('7')]: 'Gone' },
    lost: false,
    tries: 0
  }
  const back = (value: unknown): unknown => parseEdit(JSON.parse(JSON.stringify(value)))

  it.each([
    ['a feed', feed],
    ['a folder', folder],
    [
      'a follow',
      {
        ...feed,
        remoteId: undefined,
        sent: undefined,
        wish: { kind: 'follow', folder: folder.ref, folderName: 'News' }
      }
    ],
    [
      'a folder to delete',
      {
        ...folder,
        ref: tech,
        sent: undefined,
        refused: undefined,
        wish: { kind: 'gone', to: folder.ref }
      }
    ]
  ])('gives back %s as it was stored', (_, edit) =>
    expect(back(edit)).toEqual(JSON.parse(JSON.stringify(edit)))
  )

  it('keeps only known fields', () => {
    expect(back({ ...feed, secret: 'x', wish: { ...feed.wish, secret: 'x' } })).toEqual(feed)
  })

  it.each([
    ['no wish', { ...feed, wish: undefined }],
    ['an unknown wish', { ...feed, wish: { kind: 'archive' } }],
    ['a folder’s wish on a feed', { ...feed, wish: folder.wish }],
    ['a feed’s wish on a folder', { ...folder, wish: { kind: 'follow' } }],
    ['a folder that is no reference', { ...feed, wish: { kind: 'edit', folder: 'Tech' } }],
    [
      'an unsubscribe over an unsubscribe',
      { ...feed, wish: { kind: 'gone', before: { kind: 'gone' } } }
    ],
    ['an unknown status', { ...feed, sent: { ...feed.sent, status: 'done' } }],
    ['an unknown refusal', { ...folder, refused: 'because' }],
    ['no address', { ...feed, url: 4 }],
    ['lost names that are none', { ...folder, lostNames: { '=7': 4 } }],
    ['a lost name of no folder', { ...folder, lostNames: { 7: 'Gone' } }],
    ['a negative count', { ...feed, tries: -1 }],
    ['an edit of a feed with no id', { ...feed, remoteId: undefined, wish: { kind: 'edit' } }]
  ])('is null for %s', (_, value) => expect(back(value)).toBeNull())
})
