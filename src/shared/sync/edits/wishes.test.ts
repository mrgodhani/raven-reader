import { describe, expect, it } from 'vitest'
import type { SyncService } from '../../types'
import { Account, feedIn, listOf, url } from './testing/account'
import { listedFolder, type Edit, type ServiceList } from './types'
import { discardWish, retryWish, undoAffects, unshownFolders, type ReaderChange } from './wishes'

const [a, b] = [listedFolder('A'), listedFolder('B')]
const list: ServiceList = listOf({ A: 'A', B: 'B' }, feedIn(1, a), feedIn(2, a, b), feedIn(3, b))
/** Miniflux, where a folder's reference is its id. */
const [one, two] = [listedFolder('1'), listedFolder('2')]
const withIds = listOf({ 1: 'A', 2: 'B' }, feedIn(1, one), feedIn(2, two))

const refuse = (account: Account, code: Edit['refused'] = 'sync-folder-exists'): void => {
  const edits = account.edits.map((e) => ({ ...e, due: false, refused: code }) as Edit)
  account.state = { ...account.state, edits }
}

describe('a change', () => {
  it('is refused without a stored list, and every other operation too', () => {
    const account = new Account('feedbin', null)
    const change: ReaderChange = { kind: 'follow', url: url(9) }
    expect(account.try(change)).toEqual({ ok: false, why: 'no-list' })
    for (const operation of [retryWish, discardWish])
      expect(operation(account.state, 'e1')).toEqual({ ok: false, why: 'no-list' })
  })

  it('leaves the state it was given as it was', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(1), title: 'New', folder: b })
    const before = structuredClone(account.state)
    const given = account.state
    account.do({ kind: 'unsubscribe', url: url(1) })
    account.do({ kind: 'rename-folder', ref: b, name: 'C' })
    expect(given).toEqual(before)
  })

  it('made twice updates the one that waits', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(1), folder: b })
    account.do({ kind: 'edit-feed', url: url(1), title: 'New' })
    account.do({ kind: 'edit-feed', url: url(1), folder: null })
    expect(account.edits).toHaveLength(1)
    expect(account.edits[0].wish).toEqual({ kind: 'edit', title: 'New', folder: null })
  })

  it('is about a feed or folder that is there', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'unsubscribe', url: url(1) })
    account.do({ kind: 'delete-folder', ref: b })
    for (const change of [
      { kind: 'unsubscribe', url: url(1) },
      { kind: 'edit-feed', url: url(9), title: 'X' },
      { kind: 'edit-feed', url: url(2), folder: b },
      { kind: 'follow', url: url(9), folder: listedFolder('gone') },
      { kind: 'rename-folder', ref: b, name: 'X' },
      { kind: 'delete-folder', ref: b }
    ] satisfies ReaderChange[])
      expect(account.try(change)).toEqual({ ok: false, why: 'not-found' })
  })

  it('needs a folder where the service has no other place for a feed', () => {
    const miniflux = new Account('miniflux', withIds)
    const needed = { ok: false, why: 'needs-folder' }
    expect(miniflux.try({ kind: 'follow', url: url(9) })).toEqual(needed)
    expect(miniflux.try({ kind: 'edit-feed', url: url(1), folder: null })).toEqual(needed)
    const freshrss = new Account('freshrss', list)
    expect(freshrss.try({ kind: 'edit-feed', url: url(1), folder: null })).toEqual(needed)
    expect(freshrss.try({ kind: 'follow', url: url(9) }).ok).toBe(true)
  })

  it('to follow a feed that is followed changes nothing', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(1), title: 'New' })
    const before = account.edits
    account.do({ kind: 'follow', url: url(1), folder: b })
    account.do({ kind: 'follow', url: url(3), folder: a })
    expect(account.edits).toEqual(before)
  })
})

describe('unsubscribing', () => {
  it('undone brings back the rename and move that waited', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(1), title: 'New', folder: b })
    account.do({ kind: 'unsubscribe', url: url(1) })
    expect(account.shown).toMatchObject({ New: 'hidden' })
    account.undo('e1')
    expect(account.shown).toMatchObject({ New: 'B' })
    account.undo('e1')
    expect(account.edits).toEqual([])
  })

  it('is undone by following the address again', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'unsubscribe', url: url(1) })
    account.do({ kind: 'follow', url: url(1), folder: b })
    expect(account.edits).toEqual([])
  })

  it('from a feed still waiting to be added ends the wait, and its new folder’s', () => {
    const account = new Account('feedbin', list)
    const folder = account.do({ kind: 'new-folder', name: 'C' })
    account.do({ kind: 'follow', url: url(9), folder })
    account.do({ kind: 'unsubscribe', url: url(9) })
    expect(account.edits).toEqual([])
  })
})

describe('folder names', () => {
  const nameProblem = (service: SyncService, name: string, from = list): unknown => {
    const result = new Account(service, from).try({ kind: 'new-folder', name })
    return result.ok ? null : result.why
  }

  it('can’t be empty, in use or too long, or hold a comma on Feedbin', () => {
    expect(nameProblem('feedbin', '  ')).toBe('name-empty')
    expect(nameProblem('feedbin', ' A ')).toBe('name-taken')
    expect(nameProblem('feedbin', 'A, B')).toBe('name-comma')
    expect(nameProblem('freshrss', 'A, B')).toBeNull()
    expect(nameProblem('feedbin', '新'.repeat(255))).toBeNull()
    expect(nameProblem('feedbin', '新'.repeat(256))).toBe('name-too-long')
  })

  it('are measured on FreshRSS in bytes, as the server escapes them', () => {
    expect(nameProblem('freshrss', 'x'.repeat(191))).toBeNull()
    expect(nameProblem('freshrss', 'é'.repeat(96))).toBe('name-too-long')
    expect(nameProblem('freshrss', '&'.repeat(38))).toBeNull() // &amp; is five bytes: 190
    expect(nameProblem('freshrss', '"'.repeat(32))).toBe('name-too-long') // &quot; is six: 192
  })

  it('are free only once sent when just the service still has them', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'rename-folder', ref: a, name: 'C' })
    expect(account.try({ kind: 'rename-folder', ref: b, name: 'A' })).toEqual({
      ok: false,
      why: 'name-taken-until-sent'
    })
    // Its own old name can be given back, which leaves nothing to do.
    account.do({ kind: 'rename-folder', ref: a, name: 'A' })
    expect(account.edits).toEqual([])
  })
})

describe('a new folder', () => {
  const withMoves = (service: SyncService, from: ServiceList): Account => {
    const account = new Account(service, from)
    const folder = account.do({ kind: 'new-folder', name: 'C' })
    account.do({ kind: 'edit-feed', url: url(1), folder })
    account.do({ kind: 'edit-feed', url: url(2), folder, title: 'Two' })
    account.do({ kind: 'follow', url: url(9), folder })
    return account
  }

  it('undone takes back the moves into it and says how many', () => {
    const account = withMoves('miniflux', withIds)
    expect(undoAffects(account.state, 'e1')).toBe(3)
    account.undo('e1')
    // A feed to be added still has to go somewhere.
    expect(account.shown).toEqual({ 'Feed 1': 'A', Two: 'B', [url(9)]: 'A' })
    expect(account.edits.map((e) => e.wish)).toEqual([
      { kind: 'edit', title: 'Two' },
      { kind: 'follow', folder: one }
    ])
  })

  it('undone takes back a delete that was to send its feeds there', () => {
    const account = new Account('miniflux', withIds)
    const folder = account.do({ kind: 'new-folder', name: 'C' })
    account.do({ kind: 'delete-folder', ref: one, to: folder })
    expect(account.shown).toEqual({ 'Feed 1': 'C', 'Feed 2': 'B' })
    account.undo('e1')
    expect(account.edits).toEqual([])
  })

  it('deleted puts what was to go in it where a done delete would', () => {
    const miniflux = withMoves('miniflux', withIds)
    const made = miniflux.edits[0]
    if (made.subject !== 'folder') throw new Error('the folder is the first edit')
    miniflux.do({ kind: 'delete-folder', ref: made.ref, to: two })
    expect(miniflux.shown).toEqual({ 'Feed 1': 'B', Two: 'B', [url(9)]: 'B' })

    const feedbin = withMoves('feedbin', list)
    feedbin.do({ kind: 'delete-folder', ref: made.ref })
    expect(feedbin.shown).toMatchObject({ 'Feed 1': '', Two: '', [url(9)]: '' })
  })

  it('isn’t waited for once nothing goes in it, where folders can’t be empty', () => {
    const account = new Account('feedbin', list)
    const folder = account.do({ kind: 'new-folder', name: 'C' })
    account.do({ kind: 'edit-feed', url: url(1), folder })
    account.undo('e2')
    expect(account.edits).toEqual([])
    const miniflux = new Account('miniflux', withIds)
    miniflux.do({ kind: 'new-folder', name: 'C' })
    miniflux.do({ kind: 'edit-feed', url: url(1), title: 'New' })
    expect(miniflux.edits).toHaveLength(2)
  })

  it('renamed before it is sent is made under the new name', () => {
    const account = new Account('feedbin', list)
    const folder = account.do({ kind: 'new-folder', name: 'C' })
    account.do({ kind: 'edit-feed', url: url(1), folder })
    account.do({ kind: 'rename-folder', ref: folder, name: 'D' })
    expect(account.edits.map((e) => e.wish)).toEqual([
      { kind: 'name', name: 'D' },
      { kind: 'edit', folder, folderName: 'D' }
    ])
  })
})

describe('deleting a folder on Miniflux', () => {
  it('asks where its feeds go, but not for an empty one', () => {
    const from = { ...withIds, feeds: [feedIn(1, one)] }
    const account = new Account('miniflux', from)
    expect(account.try({ kind: 'delete-folder', ref: one })).toMatchObject({ why: 'needs-folder' })
    expect(account.try({ kind: 'delete-folder', ref: one, to: one })).toMatchObject({
      why: 'not-found'
    })
    expect(account.try({ kind: 'delete-folder', ref: two }).ok).toBe(true)
  })

  it('still asks when its only feed waits to leave it', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'edit-feed', url: url(1), folder: two })
    expect(account.try({ kind: 'delete-folder', ref: one })).toMatchObject({ why: 'needs-folder' })
  })

  it('is not possible for the last one shown', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'delete-folder', ref: one, to: two })
    expect(account.try({ kind: 'delete-folder', ref: two, to: one })).toMatchObject({
      why: 'last-folder'
    })
  })
})

describe('a feed in several folders', () => {
  it('names the ones Raven doesn’t show before a move takes it out of them', () => {
    const { state } = new Account('feedbin', list)
    expect(unshownFolders(state, { url: url(2) }, null, [a])).toEqual([{ ref: b, name: 'B' }])
    expect(unshownFolders(state, { url: url(2) }, b, [a])).toEqual([])
    expect(unshownFolders(state, { url: url(1) }, b, [a])).toEqual([])
  })

  it('names those a waiting move or folder delete hides, under the names shown', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(2), folder: null })
    account.do({ kind: 'rename-folder', ref: a, name: 'C' })
    account.do({ kind: 'delete-folder', ref: b })
    expect(unshownFolders(account.state, { url: url(2) }, null, [])).toEqual([
      { ref: a, name: 'C' },
      { ref: b, name: 'B' }
    ])
  })

  it('is no question where a feed has one folder', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'edit-feed', url: url(1), folder: two })
    expect(unshownFolders(account.state, { url: url(1) }, two, [])).toEqual([])
  })

  it('keeps the folders the reader agreed to leave', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(2), folder: null })
    expect(account.edits[0]).toMatchObject({ leaves: [a, b] })
  })
})

describe('a refused change', () => {
  it('makes way for a new one to the same feed or folder', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(1), folder: b, title: 'New' })
    account.do({ kind: 'rename-folder', ref: a, name: 'C' })
    refuse(account)
    account.do({ kind: 'unsubscribe', url: url(1) })
    account.do({ kind: 'rename-folder', ref: a, name: 'D' })
    expect(account.edits.map((e) => [e.wish, e.refused])).toEqual([
      [{ kind: 'gone' }, undefined],
      [{ kind: 'name', name: 'D' }, undefined]
    ])
  })

  it('can’t be undone, only tried again or discarded', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(1), title: 'New' })
    expect(discardWish(account.state, 'e1')).toEqual({ ok: false, why: 'busy' })
    refuse(account, 'sync-not-applied')
    expect(() => account.undo('e1')).toThrow('busy')
    expect(retryWish(account.state, 'e1')).toMatchObject({ ok: true, edits: [{ due: true }] })
    expect(discardWish(account.state, 'e1')).toEqual({ ok: true, edits: [] })
  })

  it('asks for another name, folder or destination where the same can’t work', () => {
    const named = new Account('feedbin', list)
    named.do({ kind: 'rename-folder', ref: a, name: 'C' })
    refuse(named, 'sync-folder-exists')
    expect(retryWish(named.state, 'e1')).toEqual({ ok: false, why: 'needs-answer' })
    expect(retryWish(named.state, 'e1', { name: 'B' })).toEqual({ ok: false, why: 'name-taken' })
    expect(retryWish(named.state, 'e1', { name: 'D' })).toMatchObject({
      edits: [{ wish: { name: 'D' }, due: true }]
    })

    const deleted = new Account('miniflux', withIds)
    deleted.do({ kind: 'delete-folder', ref: one, to: two })
    refuse(deleted, 'sync-folder-kept')
    expect(retryWish(deleted.state, 'e1')).toEqual({ ok: false, why: 'needs-answer' })
    expect(retryWish(deleted.state, 'e1', { to: two }).ok).toBe(true)

    const moved = new Account('feedbin', list)
    moved.do({ kind: 'edit-feed', url: url(1), folder: null })
    refuse(moved, 'sync-folders-changed')
    expect(retryWish(moved.state, 'e1')).toEqual({ ok: false, why: 'needs-answer' })
    moved.state = { ...moved.state, list: { ...list, feeds: [feedIn(1, a, b)] } }
    expect(retryWish(moved.state, 'e1', { folder: null })).toMatchObject({
      edits: [{ leaves: [a, b] }]
    })
  })

  it('makes its new folder again if that was discarded meanwhile', () => {
    const account = new Account('feedbin', list)
    const folder = account.do({ kind: 'new-folder', name: 'C' })
    account.do({ kind: 'edit-feed', url: url(1), folder })
    refuse(account, 'sync-folder-name')
    // Its folder is still refused, so that has to be answered for.
    expect(retryWish(account.state, 'e2')).toEqual({ ok: false, why: 'needs-answer' })
    const discarded = discardWish(account.state, 'e1')
    if (!discarded.ok) throw new Error(discarded.why)
    const again = retryWish({ ...account.state, edits: discarded.edits }, 'e2')
    expect(again).toMatchObject({ ok: true })
    account.state = { ...account.state, edits: again.ok ? again.edits : [] }
    expect(account.shown).toMatchObject({ 'Feed 1': 'C' })
  })
})
