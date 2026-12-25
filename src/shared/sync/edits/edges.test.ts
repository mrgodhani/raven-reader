// What an independent review found where the rules meet: another app's changes between syncs,
// feeds that share an address, and answers that come after the reader has changed their mind.
import { describe, expect, it } from 'vitest'
import { nextEdit } from './settle'
import { Account, feedIn, listOf, url } from './testing/account'
import { listedFolder, type Edit, type ServiceList } from './types'
import { retryWish, undoAffects, unshownFolders, type RetryAnswer, type WishResult } from './wishes'

const [a, b, d, z] = ['A', 'B', 'D', 'Z'].map(listedFolder)
const [one, two, three] = ['1', '2', '3'].map(listedFolder)
const list: ServiceList = listOf({ A: 'A', B: 'B' }, feedIn(1, a), feedIn(2, b))
const withIds = listOf({ 1: 'A', 2: 'B', 3: 'C' }, feedIn(1, one), feedIn(2, two))

const retry = (account: Account, id: string, answer?: RetryAnswer): WishResult => {
  const result = retryWish(account.state, id, answer)
  if (result.ok) account.state = { ...account.state, edits: result.edits }
  return result
}
const loseThreeTimes = (account: Account, now: ServiceList): void => {
  for (let i = 0; i < 3; i++) {
    account.send({ kind: 'lost' })
    account.read(now)
  }
}
const needsAnswer = { ok: false, why: 'needs-answer' }

describe('a rename of a folder that has gone', () => {
  it('leaves its new name to the changes that put feeds in it, where folders are names', () => {
    for (const service of ['feedbin', 'freshrss'] as const) {
      const account = new Account(service, list)
      account.do({ kind: 'rename-folder', ref: a, name: 'World' })
      account.do({ kind: 'edit-feed', url: url(2), folder: a })
      account.send({ kind: 'gone' })
      expect(account.send()).toMatchObject({ kind: 'edit-feed', folder: { name: 'World' } })
    }
  })
})

describe('trying again', () => {
  it('asks about a folder another app has put the feed in since', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'edit-feed', url: url(1), folder: b })
    loseThreeTimes(account, list)
    account.read(listOf({ A: 'A', B: 'B', Z: 'Z' }, feedIn(1, a, z), feedIn(2, b)))
    expect(retry(account, 'e1')).toEqual(needsAnswer)
    expect(retry(account, 'e1', { folder: b })).toMatchObject({ ok: true })
    expect(account.send()).toMatchObject({ leaves: ['A', 'Z'] })
  })

  it('doesn’t ask when only the name was to change, or nothing new has happened', () => {
    const account = new Account('feedbin', listOf({ A: 'A', B: 'B' }, feedIn(1, a, b)))
    account.do({ kind: 'edit-feed', url: url(1), title: 'New' })
    loseThreeTimes(account, account.state.list!)
    expect(retry(account, 'e1').ok).toBe(true)
    account.do({ kind: 'edit-feed', url: url(1), folder: a })
    loseThreeTimes(account, account.state.list!)
    expect(retry(account, 'e1').ok).toBe(true)
  })

  it('an unsubscribe forgets the new folder the feed was to go in, if that is gone', () => {
    const account = new Account('feedbin', list)
    const folder = account.do({ kind: 'new-folder', name: 'New' })
    account.do({ kind: 'edit-feed', url: url(1), folder, title: 'One' })
    account.do({ kind: 'unsubscribe', url: url(1) })
    account.send()
    account.read(list)
    expect(account.edits).toMatchObject([{ id: 'e2', refused: 'sync-not-applied' }])
    expect(retry(account, 'e2').ok).toBe(true)
    account.undo('e2')
    expect(account.edits.map((e) => e.wish)).toEqual([{ kind: 'edit', title: 'One' }])
  })

  it('a refused new folder tries what was refused with it too', () => {
    for (const [service, from] of [
      ['miniflux', withIds],
      ['freshrss', list]
    ] as const) {
      const account = new Account(service, from)
      const folder = account.do({ kind: 'new-folder', name: 'Label' })
      account.do({ kind: 'edit-feed', url: url(1), folder })
      account.do({ kind: 'edit-feed', url: url(2), folder })
      account.send({ kind: 'refused', code: 'sync-folder-name' })
      expect(account.edits.map((e) => e.refused)).toEqual(Array(3).fill('sync-folder-name'))
      expect(nextEdit(account.state)).toBeNull()
      expect(retry(account, 'e2')).toEqual(needsAnswer)
      expect(retry(account, 'e1')).toEqual(needsAnswer)
      expect(retry(account, 'e1', { name: 'Free' }).ok).toBe(true)
      expect(account.edits.map((e) => e.refused)).toEqual(Array(3).fill(undefined))
      expect(account.shown).toEqual({ 'Feed 1': 'Free', 'Feed 2': 'Free' })
    }
  })
})

describe('a new folder’s name', () => {
  it('refused for a name the reader has changed meanwhile goes out under the new one', () => {
    const account = new Account('freshrss', list)
    const folder = account.do({ kind: 'new-folder', name: 'Label' })
    account.do({ kind: 'edit-feed', url: url(1), folder })
    account.send({ kind: 'refused', code: 'sync-folder-name' }, () =>
      account.do({ kind: 'rename-folder', ref: folder, name: 'Free' })
    )
    expect(account.send()).toMatchObject({ kind: 'edit-feed', folder: { name: 'Free' } })
  })

  it('can’t differ from another’s only in its capitals', () => {
    const account = new Account('miniflux', listOf({ 1: 'Tech' }, feedIn(1, one)))
    expect(account.try({ kind: 'new-folder', name: 'tech' })).toEqual({
      ok: false,
      why: 'name-taken'
    })
    expect(account.try({ kind: 'rename-folder', ref: one, name: 'tech' }).ok).toBe(true)
  })
})

describe('undoing a new folder', () => {
  it('leaves a feed to be added in another new one where no other is left', () => {
    const account = new Account('miniflux', listOf({ 1: 'A' }, feedIn(1, one)))
    const first = account.do({ kind: 'new-folder', name: 'X' })
    account.do({ kind: 'follow', url: url(9), folder: first })
    const second = account.do({ kind: 'new-folder', name: 'Y' })
    account.do({ kind: 'delete-folder', ref: one, to: second })
    account.undo('e1')
    account.send({ kind: 'done', remoteId: '7' })
    expect(account.send()).toMatchObject({ kind: 'subscribe', folder: { remote: '7', name: 'Y' } })
  })

  it('takes back the delete that would leave Miniflux without a folder', () => {
    const account = new Account('miniflux', listOf({ 1: 'A' }))
    account.do({ kind: 'new-folder', name: 'X' })
    account.do({ kind: 'delete-folder', ref: one })
    expect(undoAffects(account.state, 'e1')).toBe(1)
    account.undo('e1')
    expect(account.edits).toEqual([])
  })
})

describe('an answer that the feed or folder is gone', () => {
  it('confirms an unsubscribe and a folder delete, which wait for the list as ever', () => {
    const account = new Account('freshrss', list)
    account.do({ kind: 'unsubscribe', url: url(2) })
    account.do({ kind: 'delete-folder', ref: a })
    account.send({ kind: 'gone' })
    account.send({ kind: 'gone' })
    expect(account.shown).toEqual({ 'Feed 1': '', 'Feed 2': 'hidden' })
    account.read(listOf({}, feedIn(1)))
    expect(account.edits).toEqual([])
  })

  it('never loses a follow, or an unsubscribe made meanwhile', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'follow', url: url(9), folder: a })
    account.send({ kind: 'gone' })
    account.read({ ...list, feeds: [...list.feeds, feedIn(9)] })
    expect(account.send()).toMatchObject({ kind: 'edit-feed', folder: { name: 'A' } })

    const other = new Account('feedbin', list)
    other.do({ kind: 'edit-feed', url: url(1), title: 'New' })
    other.send({ kind: 'gone' }, () => other.do({ kind: 'unsubscribe', url: url(1) }))
    expect(other.shown).toMatchObject({ New: 'hidden' })
  })
})

describe('another app', () => {
  it('making the same rename makes it done, and what is left uses the new name', () => {
    for (const service of ['feedbin', 'freshrss'] as const) {
      const account = new Account(service, list)
      account.do({ kind: 'rename-folder', ref: a, name: 'D' })
      account.do({ kind: 'edit-feed', url: url(2), folder: a })
      account.read(listOf({ D: 'D', B: 'B' }, feedIn(1, d), feedIn(2, b)))
      expect(account.shown).toEqual({ 'Feed 1': 'D', 'Feed 2': 'D' })
      expect(account.send()).toMatchObject({ kind: 'edit-feed', folder: { name: 'D' } })
      expect(account.send()).toBeNull()
    }
  })

  it('renaming the folder Raven has just made doesn’t refuse it', () => {
    const account = new Account('miniflux', withIds)
    const folder = account.do({ kind: 'new-folder', name: 'N' })
    account.do({ kind: 'edit-feed', url: url(1), folder })
    account.send({ kind: 'done', remoteId: '7' })
    account.send()
    const now = listOf({ 2: 'B', 7: 'Z' }, feedIn(1, listedFolder('7')), feedIn(2, two))
    account.read(now)
    expect(account.edits).toEqual([])
  })

  it('deleting a destination sends the feeds where that folder’s own were to go', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'delete-folder', ref: one, to: two })
    account.do({ kind: 'delete-folder', ref: two, to: three })
    account.read(listOf({ 1: 'A', 3: 'C' }, feedIn(1, one)))
    expect(account.shown).toEqual({ 'Feed 1': 'C' })
    expect(account.send()).toMatchObject({ kind: 'delete-folder', to: { remote: '3' } })
  })

  it('deleting the folder of a refused follow leaves the feed where it turns up', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'follow', url: url(9), folder: one })
    account.send({ kind: 'refused', code: 'sync-feed-refused' })
    account.read(listOf({ 2: 'B' }, feedIn(2, two), feedIn(9, two)))
    expect(account.edits).toEqual([])
  })
})

describe('a changed mind', () => {
  it('about a rename that never went out leaves nothing to send', () => {
    const account = new Account('freshrss', list)
    account.do({ kind: 'rename-folder', ref: a, name: 'D' })
    account.send({ kind: 'stopped', cause: 'unavailable' }, () =>
      account.do({ kind: 'rename-folder', ref: a, name: 'A' })
    )
    expect(account.edits).toEqual([])
  })

  it('about unsubscribing from a feed just added doesn’t add it twice', () => {
    const account = new Account('miniflux', withIds)
    account.do({ kind: 'follow', url: url(9), folder: one })
    account.send({ kind: 'lost' }, () => account.do({ kind: 'unsubscribe', url: url(9) }))
    account.read({ ...withIds, feeds: [...withIds.feeds, feedIn(9, one)] })
    account.undo('e1')
    expect(nextEdit(account.state)?.edit.kind).not.toBe('subscribe')
  })

  it('about a follow the service redirected agrees to leave the folder Raven put it in', () => {
    const account = new Account('feedbin', list)
    account.do({ kind: 'follow', url: url('old'), folder: a })
    account.send({ kind: 'done', remoteId: '9' }, () =>
      account.do({ kind: 'edit-feed', url: url('old'), title: 'T' })
    )
    account.read({ ...list, feeds: [...list.feeds, feedIn(9, a)] })
    account.do({ kind: 'edit-feed', url: url(9), folder: b })
    expect(account.send()).toMatchObject({ folder: { name: 'B' }, leaves: ['A'] })
  })
})

describe('two feeds with one address', () => {
  const second = { ...feedIn(5, b), url: url(1) }
  const both: ServiceList = { ...list, feeds: [feedIn(1, a), second] }
  const byFeed = (edits: readonly Edit[]): Array<string | undefined> => edits.map((e) => e.remoteId)

  it('are changed one at a time, each by its own id', () => {
    const account = new Account('freshrss', both)
    account.do({ kind: 'edit-feed', url: url(1), remoteId: '5', title: 'Five' })
    account.do({ kind: 'edit-feed', url: url(1), remoteId: '1', title: 'One' })
    expect(account.shown).toEqual({ One: 'A', Five: 'B' })
    account.do({ kind: 'unsubscribe', url: url(1), remoteId: '5' })
    expect(byFeed(account.edits)).toEqual(['5', '1'])
    expect(account.shown).toEqual({ One: 'A', Five: 'hidden' })
    // Pressed twice, it doesn't go on to the other feed.
    expect(account.try({ kind: 'unsubscribe', url: url(1), remoteId: '5' }).ok).toBe(false)
  })

  it('are found by the address when nothing says which, the shown one first', () => {
    const account = new Account('freshrss', both)
    account.do({ kind: 'unsubscribe', url: url(1), remoteId: '1' })
    account.do({ kind: 'unsubscribe', url: url(1) })
    expect(byFeed(account.edits)).toEqual(['1', '5'])
    expect(account.try({ kind: 'unsubscribe', url: url(1) })).toMatchObject({ why: 'not-found' })
  })

  it('are told apart when asking about folders Raven doesn’t show', () => {
    const { state } = new Account('feedbin', {
      ...both,
      feeds: [feedIn(1, a), { ...second, folders: [a, b] }]
    })
    expect(unshownFolders(state, { url: url(1), remoteId: '5' }, null, [a])).toMatchObject([
      { ref: b }
    ])
    expect(unshownFolders(state, { url: url(1), remoteId: '1' }, null, [a])).toEqual([])
  })
})
