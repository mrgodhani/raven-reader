import { describe, expect, it } from 'vitest'
import { MAX_CHANGES, type ManageChange, type ManageReply } from '@shared/sync/manage'
import { MANAGE_RULES, SERVICES } from '@shared/sync/services'
import type { AccountSyncStatus } from '@shared/sync/types'
import type { Feed, LibraryMeta, SyncAccount } from '@shared/types'
import { listAccounts } from './accounts'
import {
  LOCAL_RULES,
  applyLocally,
  inParts,
  joinReplies,
  managementOf,
  tally,
  type LocalChange
} from './manage'

const account: SyncAccount = {
  id: 'miniflux-1',
  service: 'miniflux',
  serverUrl: 'https://reader.example.com',
  username: '',
  hasSecret: true,
  addedAt: '2026-11-29T10:00:00Z'
}
const status = (canManage: boolean): AccountSyncStatus => ({
  accountId: account.id,
  phase: 'synced',
  lastSyncAt: null,
  error: null,
  pending: 0,
  waitingEdits: 0,
  refusedEdits: 0,
  canManage
})
const [local, miniflux] = listAccounts([account])

describe('what an account allows', () => {
  const services = (over: Partial<(typeof SERVICES)['miniflux']>): typeof SERVICES => ({
    ...SERVICES,
    miniflux: { ...SERVICES.miniflux, ...over }
  })
  const managed = services({ manage: MANAGE_RULES.miniflux })

  it('is always ready for Local', () => {
    expect(managementOf(local, undefined)).toEqual({ state: 'ready', rules: LOCAL_RULES })
  })

  it('follows the service’s rules once its list is stored, and waits for a sync until then', () => {
    expect(managementOf(miniflux, status(true), managed)).toEqual({
      state: 'ready',
      rules: MANAGE_RULES.miniflux
    })
    expect(managementOf(miniflux, status(false), managed)).toEqual({ state: 'after-sync' })
    expect(managementOf(miniflux, undefined, managed)).toEqual({ state: 'after-sync' })
  })

  it('is read-only for a service Raven can’t change, or can’t sync', () => {
    expect(managementOf(miniflux, status(true), services({ manage: null }))).toEqual({
      state: 'on-service'
    })
    const unsynced = services({ protocol: null, manage: MANAGE_RULES.miniflux })
    expect(managementOf(miniflux, status(true), unsynced)).toEqual({ state: 'no-sync' })
  })
})

describe('changes to Local', () => {
  const feed = (id: string, folderId: string | null = null): Feed => ({
    id,
    title: id,
    url: `https://${id}.example/feed`,
    siteUrl: `https://${id}.example`,
    folderId,
    color: '#555555',
    kind: 'article',
    status: 'ok'
  })
  const lib: LibraryMeta = {
    folders: [
      { id: 'tech', name: 'Tech' },
      { id: 'theirs', name: 'Daily', accountId: 'miniflux-1' }
    ],
    feeds: [feed('a', 'tech'), feed('b')]
  }
  const folderOf = (meta: LibraryMeta, id: string): string | undefined =>
    meta.folders.find((f) => f.id === meta.feeds.find((x) => x.id === id)?.folderId)?.name

  it('makes each kind, all in one new state', () => {
    const { state, reply } = applyLocally(lib, [
      { kind: 'new-folder', name: 'News' },
      { kind: 'rename-folder', folderId: 'tech', name: 'Gadgets' },
      { kind: 'edit-feed', feedId: 'b', title: 'Bee', folder: { id: 'tech' } }
    ])
    expect(reply).toEqual({
      kind: 'made',
      results: [{ state: 'done' }, { state: 'done' }, { state: 'done' }]
    })
    expect(state.folders.map((f) => f.name)).toEqual(['Gadgets', 'Daily', 'News'])
    expect(folderOf(state, 'b')).toBe('Gadgets')
    expect(state.feeds[1].title).toBe('Bee')
    const after = applyLocally(state, [
      { kind: 'unsubscribe', feedId: 'a' },
      { kind: 'delete-folder', folderId: 'tech' }
    ]).state
    expect(after.feeds.map((f) => [f.id, f.folderId])).toEqual([['b', null]])
  })

  it('makes a new folder once for all the feeds that go in it', () => {
    const { state } = applyLocally(lib, [
      { kind: 'edit-feed', feedId: 'a', folder: { name: ' New ' } },
      { kind: 'edit-feed', feedId: 'b', folder: { name: ' New ' } }
    ])
    expect(state.folders.filter((f) => f.name === 'New')).toHaveLength(1)
    expect([folderOf(state, 'a'), folderOf(state, 'b')]).toEqual(['New', 'New'])
  })

  it.each<[LocalChange, string]>([
    [{ kind: 'new-folder', name: ' ' }, 'name-empty'],
    [{ kind: 'new-folder', name: 'TECH' }, 'name-taken'],
    [{ kind: 'edit-feed', feedId: 'a', folder: { name: 'tech' } }, 'name-taken'],
    [{ kind: 'rename-folder', folderId: 'tech', name: '' }, 'name-empty']
  ])('changes nothing when a name can’t be used: %o', (change, why) => {
    const made = applyLocally(lib, [{ kind: 'unsubscribe', feedId: 'b' }, change])
    expect(made).toEqual({ state: lib, reply: { kind: 'failed', why } })
  })

  it('says so when the feed or folder has gone', () => {
    const { state, reply } = applyLocally(lib, [
      { kind: 'edit-feed', feedId: 'nobody', title: 'X' },
      { kind: 'rename-folder', folderId: 'nothing', name: 'X' }
    ])
    expect(reply).toEqual({ kind: 'made', results: [{ state: 'gone' }, { state: 'gone' }] })
    expect(state).toEqual(lib)
  })
})

describe('a selection larger than one call takes', () => {
  const ID = 'feedbin-a1'
  const move = (n: number, name: string): ManageChange => ({
    kind: 'edit-feed',
    feedId: `${ID}:f:${n}`,
    folder: { name }
  })

  it('goes in parts, and only the first makes the new folder', () => {
    const changes = Array.from({ length: MAX_CHANGES + 2 }, (_, n) => move(n, ' A:B '))
    const parts = inParts(ID, changes)
    expect(parts.map((p) => p.length)).toEqual([MAX_CHANGES, 2])
    expect(parts[0]).toEqual(changes.slice(0, MAX_CHANGES))
    expect(parts[1]).toEqual(
      changes.slice(MAX_CHANGES).map((c) => ({ ...c, folder: { id: `${ID}:d:A%3AB` } }))
    )
  })

  it('stays whole when it fits', () => {
    const changes = [move(1, 'A')]
    expect(inParts(ID, changes)).toEqual([changes])
  })

  it('has one answer: every result in order, with a part that failed as not changed', () => {
    const made: ManageReply = { kind: 'made', results: [{ state: 'done' }] }
    const failed: ManageReply = { kind: 'failed', why: 'not-found' }
    expect(joinReplies([made, made], [1, 1])).toEqual({
      kind: 'made',
      results: [{ state: 'done' }, { state: 'done' }]
    })
    expect(joinReplies([made, failed], [1, 2])).toEqual({
      kind: 'made',
      results: [{ state: 'done' }, { state: 'gone' }, { state: 'gone' }]
    })
    expect(joinReplies([failed, failed], [1, 1])).toEqual(failed)
    expect(joinReplies([], [])).toEqual({ kind: 'made', results: [] })
  })

  it('asks its questions together', () => {
    const ask = (feedId: string) => ({
      kind: 'ask-folders' as const,
      feeds: [{ feedId, folders: ['A'] }]
    })
    expect(joinReplies([ask('1'), { kind: 'made', results: [] }, ask('2')], [1, 1, 1])).toEqual({
      kind: 'ask-folders',
      feeds: [
        { feedId: '1', folders: ['A'] },
        { feedId: '2', folders: ['A'] }
      ]
    })
  })
})

it('counts what became of many changes, a change taken back in none of them', () => {
  expect(
    tally([
      { state: 'done' },
      { state: 'done', feedId: 'x' },
      { state: 'waiting', id: '1' },
      { state: 'not-confirmed', id: '2' },
      { state: 'refused', id: '3', code: 'sync-server' },
      { state: 'gone' },
      { state: 'undone' }
    ])
  ).toEqual({ done: 2, waiting: 1, notConfirmed: 1, failed: 2 })
})
