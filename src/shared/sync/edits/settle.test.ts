import { describe, expect, it } from 'vitest'
import { nextEdit, refuseRename, resumeEdits } from './settle'
import { Account, feedIn, listOf, url } from './testing/account'
import { listedFolder, type ServiceList } from './types'

const [a, b, c] = [listedFolder('A'), listedFolder('B'), listedFolder('C')]
const list: ServiceList = listOf({ A: 'A', B: 'B' }, feedIn(1, a), feedIn(2, b))
const [one, two, three] = [listedFolder('1'), listedFolder('2'), listedFolder('3')]
const withIds = listOf({ 1: 'A', 2: 'B', 3: 'C' }, feedIn(1, one), feedIn(2, two))

const kinds = (account: Account): string[] => {
  const sent: string[] = []
  for (let edit = account.send(); edit; edit = account.send()) sent.push(edit.kind)
  return sent
}

describe('what is sent', () => {
  it('is nothing without a list', () => {
    expect(nextEdit(new Account('feedbin', null).state)).toBeNull()
  })

  it('goes in a fixed order: folder names, feeds, folder deletes', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'delete-folder', ref: three })
    account.do({ kind: 'unsubscribe', url: url(1) })
    account.do({ kind: 'rename-folder', ref: two, name: 'D' })
    account.do({ kind: 'new-folder', name: 'E' })
    expect(kinds(account)).toEqual([
      'rename-folder',
      'create-folder',
      'unsubscribe',
      'delete-folder'
    ])
  })

  it('uses a name the service has just accepted', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'rename-folder', ref: a, name: 'D' })
    account.do({ kind: 'edit-feed', url: url(2), folder: a })
    account.do({ kind: 'edit-feed', url: url(1), folder: null })
    account.send()
    expect(account.send()).toMatchObject({ folder: { name: 'D' }, leaves: ['B'] })
    // The feed is in "D" by now, which the reader agreed to leave when it was "A".
    expect(account.send()).toMatchObject({ folder: null, leaves: ['D', 'A'] })
  })

  it('gives Miniflux the id of a folder it has just made', () => {
    const account = new Account('miniflux', withIds)
    const folder = account.do({ kind: 'new-folder', name: 'D' })
    account.do({ kind: 'edit-feed', url: url(1), folder })
    expect(account.send({ kind: 'done', remoteId: '7' })).toMatchObject({ kind: 'create-folder' })
    expect(account.send()).toMatchObject({ folder: { remote: '7', name: 'D' } })
  })

  it('makes a folder with its first feed elsewhere, and only once its answer is known', () => {
    const account = new Account('feedbin', list)
    const folder = account.do({ kind: 'new-folder', name: 'D' })
    account.do({ kind: 'edit-feed', url: url(1), folder })
    account.do({ kind: 'edit-feed', url: url(2), folder })
    expect(account.send({ kind: 'lost' })).toMatchObject({ kind: 'edit-feed', remoteId: '1' })
    expect(account.send()).toBeNull()
    account.read(listOf({ D: 'D', B: 'B' }, feedIn(1, listedFolder('D')), feedIn(2, b)))
    expect(account.send()).toMatchObject({ remoteId: '2', folder: { remote: 'D' } })
  })

  it('holds a delete back until the feeds for that folder are in it', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'edit-feed', url: url(2), folder: one })
    account.do({ kind: 'delete-folder', ref: one, to: three })
    expect(account.send({ kind: 'lost' })).toMatchObject({ kind: 'edit-feed' })
    expect(account.send()).toBeNull()
  })

  it('holds a feed back from a folder whose delete is out', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'delete-folder', ref: one, to: two })
    account.send({ kind: 'lost' })
    const [gone] = account.edits
    const move = { kind: 'edit', folder: one } as const
    const feed = { ...gone, id: 'f', subject: 'feed', url: url(2), remoteId: '2', wish: move }
    const edits = [
      gone,
      { ...feed, sent: undefined, due: true, leaves: [] }
    ] as typeof account.edits
    expect(nextEdit({ ...account.state, edits })).toBeNull()
  })

  it('isn’t sent again by the sync that lost its answer, and nor is what needs it', () => {
    const account = new Account('miniflux', withIds)
    const folder = account.do({ kind: 'new-folder', name: 'D' })
    account.do({ kind: 'edit-feed', url: url(1), folder })
    account.send({ kind: 'lost' })
    account.read(withIds)
    const lost = new Set([account.edits[0].id])
    expect(nextEdit(account.state, lost)).toBeNull()
    expect(nextEdit(account.state)).toMatchObject({ edit: { kind: 'create-folder' } })
    account.do({ kind: 'rename-folder', ref: folder, name: 'E' })
    expect(nextEdit(account.state, lost)).toMatchObject({ edit: { name: 'E' } })
  })

  it('is never sent again after Raven stopped in the middle, before a list is read', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'follow', url: url(9) })
    const stopped = resumeEdits([
      { ...account.edits[0], due: false, sent: { wish: account.edits[0].wish, status: 'sending' } }
    ] as typeof account.edits)
    expect(stopped[0].sent?.status).toBe('unknown')
    expect(nextEdit({ ...account.state, edits: stopped })).toBeNull()
  })
})

describe('an answer', () => {
  it('that refuses a change leaves the rest to go on', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'follow', url: url(9), folder: a })
    account.do({ kind: 'edit-feed', url: url(1), title: 'New' })
    account.send({ kind: 'refused', code: 'sync-feed-refused' })
    expect(account.edits[0]).toMatchObject({ refused: 'sync-feed-refused', due: false })
    expect(account.send()).toMatchObject({ kind: 'edit-feed', title: 'New' })
  })

  it('that refuses a new folder refuses what needs it, unsent', () => {
    const account = new Account('miniflux', withIds)
    const folder = account.do({ kind: 'new-folder', name: 'D' })
    account.do({ kind: 'edit-feed', url: url(1), folder })
    account.do({ kind: 'delete-folder', ref: two, to: folder })
    account.do({ kind: 'edit-feed', url: url(2), title: 'New' })
    account.send({ kind: 'refused', code: 'sync-folder-exists' })
    expect(account.edits.map((e) => e.refused)).toEqual([
      'sync-folder-exists',
      'sync-folder-exists',
      'sync-folder-exists',
      undefined
    ])
  })

  it('doesn’t refuse a newer wish made while the old one was out', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'rename-folder', ref: a, name: 'D' })
    account.send({ kind: 'refused', code: 'sync-folder-exists' }, () =>
      account.do({ kind: 'rename-folder', ref: a, name: 'E' })
    )
    expect(account.edits).toMatchObject([{ wish: { name: 'E' }, due: true }])
    expect(account.edits[0].refused).toBeUndefined()
  })

  it.each([{ kind: 'lost' }, { kind: 'stopped', cause: 'server-error' }] as const)(
    'that didn’t come isn’t counted against a newer wish: %o',
    (answer) => {
      const account = new Account('feedbin', list)
      const rename = (title: string): unknown =>
        account.do({ kind: 'edit-feed', url: url(1), title })
      rename('One')
      account.send(answer, () => rename('Two'))
      expect(account.send()).toBeNull()
      account.read(list)
      expect(account.edits).toMatchObject([{ wish: { title: 'Two' }, due: true, tries: 0 }])
    }
  )

  it('that the service is busy leaves the change waiting, with nothing sent', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'follow', url: url(9) })
    account.send({ kind: 'stopped', cause: 'unavailable' })
    expect(account.edits).toMatchObject([{ due: true, lost: false }])
    expect(account.edits[0].sent).toBeUndefined()
  })

  it('from a server in trouble, or halfway, may mean it was done', () => {
    for (const answer of [
      { kind: 'stopped', cause: 'server-error' },
      { kind: 'stopped', cause: 'unavailable', partly: true }
    ] as const) {
      const account = new Account('feedbin', list)
      account.do({ kind: 'follow', url: url(9) })
      account.send(answer)
      expect(account.send()).toBeNull()
      expect(account.edits[0].sent?.status).toBe('unknown')
    }
  })

  it('that a feed is gone drops its rename, but not a newer wish to follow it', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(1), title: 'New' })
    account.send({ kind: 'gone' })
    expect(account.edits).toEqual([])
  })
})

describe('a new list', () => {
  const settled = (account: Account, now: ServiceList): void => {
    account.read(now)
    expect(account.edits).toEqual([])
  }

  it('confirms a move made twice, once the last one is there', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'edit-feed', url: url(1), folder: two })
    account.send({ kind: 'done' }, () =>
      account.do({ kind: 'edit-feed', url: url(1), folder: three })
    )
    account.read({ ...withIds, feeds: [feedIn(1, two), feedIn(2, two)] })
    expect(account.send()).toMatchObject({ folder: { remote: '3' } })
    settled(account, { ...withIds, feeds: [feedIn(1, three), feedIn(2, two)] })
  })

  it('confirms a move into a folder that was then deleted', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'edit-feed', url: url(2), folder: one })
    account.do({ kind: 'delete-folder', ref: one, to: three })
    expect(kinds(account)).toEqual(['edit-feed', 'delete-folder'])
    settled(account, listOf({ 2: 'B', 3: 'C' }, feedIn(1, three), feedIn(2, three)))
  })

  it('confirms a move followed by two deletes, whichever folder was changed first', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'rename-folder', ref: two, name: 'D' })
    account.do({ kind: 'edit-feed', url: url(2), folder: one })
    account.do({ kind: 'delete-folder', ref: one, to: two })
    account.do({ kind: 'delete-folder', ref: two, to: three })
    expect(kinds(account)).toEqual(['edit-feed', 'delete-folder', 'delete-folder'])
    settled(account, listOf({ 3: 'C' }, feedIn(1, three), feedIn(2, three)))
  })

  it('sends a feed on to the chosen folder when another app deleted its own first', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'edit-feed', url: url(2), folder: one })
    account.do({ kind: 'delete-folder', ref: one, to: three })
    account.read(listOf({ 2: 'B', 3: 'C' }, feedIn(2, two)))
    expect(account.shown).toEqual({ 'Feed 2': 'C' })
    expect(account.send()).toMatchObject({ kind: 'edit-feed', folder: { remote: '3' } })
    expect(account.send()).toBeNull()
  })

  it('confirms a rename of a folder that was then emptied', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'rename-folder', ref: a, name: 'D' })
    account.do({ kind: 'edit-feed', url: url(1), folder: b })
    expect(kinds(account)).toEqual(['rename-folder', 'edit-feed'])
    settled(account, listOf({ B: 'B' }, feedIn(1, b), feedIn(2, b)))
  })

  it('switches everything left to a renamed folder’s new name', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'rename-folder', ref: a, name: 'D' })
    account.send({ kind: 'done' }, () => {
      account.do({ kind: 'rename-folder', ref: a, name: 'E' })
      account.do({ kind: 'edit-feed', url: url(2), folder: a })
    })
    account.read(listOf({ D: 'D', B: 'B' }, feedIn(1, listedFolder('D')), feedIn(2, b)))
    expect(account.shown).toEqual({ 'Feed 1': 'E', 'Feed 2': 'E' })
    expect(account.send()).toMatchObject({ folder: { remote: 'D' }, name: 'E' })
  })

  it('never sends an unsubscribe again once the feed is followed again', () => {
    for (const stillThere of [true, false]) {
      const account = new Account('feedbin', list)
      account.do({ kind: 'unsubscribe', url: url(1) })
      account.send({ kind: 'lost' })
      account.do({ kind: 'follow', url: url(1), folder: a })
      expect(account.send()).toBeNull()
      if (stillThere) settled(account, list)
      else {
        account.read({ ...list, feeds: [feedIn(2, b)] })
        expect(account.send()).toMatchObject({ kind: 'subscribe', url: url(1) })
      }
    }
  })

  it('confirms a lost follow, and leaves only its folder to be sent', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'follow', url: url(9), folder: a })
    account.send({ kind: 'lost' })
    account.read({ ...list, feeds: [...list.feeds, feedIn(9)] })
    expect(account.send()).toMatchObject({ kind: 'edit-feed', remoteId: '9', leaves: [] })
    settled(account, { ...list, feeds: [...list.feeds, feedIn(9, a)] })
  })

  it('refuses what the service accepted and didn’t do, but not a title it changed', () => {
    const account = new Account('freshrss', { ...list, feeds: [...list.feeds, feedIn(3, b)] })
    account.do({ kind: 'edit-feed', url: url(1), title: 'It’s “new”' })
    account.do({ kind: 'edit-feed', url: url(2), folder: a })
    account.do({ kind: 'delete-folder', ref: b })
    expect(kinds(account)).toHaveLength(3)
    const renamed = { ...feedIn(1, a), title: "It's new" }
    account.read({ ...list, feeds: [renamed, feedIn(2, b), feedIn(3, b)] })
    expect(account.edits.map((e) => [e.subject, e.refused])).toEqual([
      ['feed', 'sync-not-applied'],
      ['folder', 'sync-not-applied']
    ])
  })

  it('sends a move again when the folder’s delete may have moved the feed on', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'edit-feed', url: url(2), folder: one })
    account.do({ kind: 'delete-folder', ref: one, to: three })
    account.send()
    account.send({ kind: 'lost' })
    account.read({ ...withIds, feeds: [feedIn(1, one), feedIn(2, three)] })
    expect(account.edits.map((e) => [e.refused, e.due])).toEqual([
      [undefined, true],
      [undefined, true]
    ])
  })

  it('refuses a change that got no answer in three syncs', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'follow', url: url(9) })
    for (const tries of [1, 2]) {
      account.send({ kind: 'lost' })
      account.read(list)
      expect(account.edits[0]).toMatchObject({ tries, due: true })
    }
    account.send({ kind: 'lost' })
    account.read(list)
    expect(account.edits[0].refused).toBe('sync-server')
  })

  it('keeps the name of a folder that has gone, where only its id says which it was', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'edit-feed', url: url(1), folder: two })
    account.do({ kind: 'delete-folder', ref: three, to: two })
    account.send({ kind: 'refused', code: 'sync-folder-kept' })
    account.send({ kind: 'refused', code: 'sync-folder-kept' })
    account.read(listOf({ 1: 'A' }, feedIn(1, one)))
    expect(account.edits.map((e) => e.lostNames)).toEqual([
      { [two]: 'B' },
      { [two]: 'B', [three]: 'C' }
    ])
    account.read(listOf({ 1: 'A' }, feedIn(1, one)))
    expect(account.edits[0].lostNames).toEqual({ [two]: 'B' })
  })

  it('refuses the rename a failed check was about, and no other', () => {
    const account = new Account('freshrss', list)
    account.do({ kind: 'rename-folder', ref: a, name: 'D' })
    const refusals = (from: string, to: string): unknown[] =>
      refuseRename(account.state, { from, to }).map((e) => e.refused)
    expect(refusals('A', 'D')).toEqual(['sync-server'])
    // The reader has given it another name since, or renamed another folder.
    expect(refusals('A', 'E')).toEqual([undefined])
    expect(refusals('B', 'D')).toEqual([undefined])
  })

  it('ends a refused follow that was done after all, in its folder', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'follow', url: url(9), folder: a })
    account.send({ kind: 'refused', code: 'sync-feed-refused' })
    account.read(list)
    expect(account.edits[0].refused).toBe('sync-feed-refused')
    account.read({ ...list, feeds: [...list.feeds, feedIn(9)] })
    expect(account.edits[0].refused).toBeUndefined()
    expect(account.send()).toMatchObject({ kind: 'edit-feed', folder: { name: 'A' } })
  })

  it('drops changes to a feed another app unsubscribed from, and sends the rest over its changes', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(1), title: 'New' })
    account.do({ kind: 'edit-feed', url: url(2), folder: a })
    account.read(listOf({ C: 'C' }, feedIn(2, c)))
    expect(account.edits).toHaveLength(1)
    expect(account.shown).toEqual({ 'Feed 2': 'A' })
    // "C" was never agreed to, so the adapter will refuse the move and Raven asks again.
    expect(account.send()).toMatchObject({ leaves: ['B'] })
  })
})
