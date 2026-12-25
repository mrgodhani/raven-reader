// The simulated services behave as the real ones were found to, and the random reader catches
// a queue that breaks a rule. Without this, a passing run would prove nothing.
import { describe, expect, it } from 'vitest'
import * as settle from '../settle'
import type { RemoteEdit, RemoteEditResult } from '../types'
import * as view from '../view'
import * as wishes from '../wishes'
import { firstFailure, runSequence, sequenceFrom, type QueueUnderTest } from './reader'
import {
  DEFAULT_FOLDER,
  SimulatedFeedbin,
  SimulatedFreshRss,
  SimulatedMiniflux,
  startService,
  type Send,
  type ServiceSetup
} from './services'

const directly: Send = (_, run) => run()

function service(setup: ServiceSetup) {
  const { service, adapter } = startService(setup)
  adapter.prepare(directly)
  return {
    service,
    edit: (edit: RemoteEdit, send = directly): RemoteEditResult => adapter.edit(edit, send),
    /** The names of a feed's folders. */
    foldersOf: (url: string): string[] | undefined => {
      const { feeds, folders } = service.list()
      const refs = feeds.find((f) => f.url === url)?.folders
      return refs?.map((ref) => folders.find((f) => f.ref === ref)?.name ?? '?')
    },
    idOf: (url: string): string => service.list().feeds.find((f) => f.url === url)?.remoteId ?? ''
  }
}

describe('simulated Feedbin', () => {
  it('answers 302 for a feed it has, 404 for an address it can’t use, 403 for a gone tagging', () => {
    const feedbin = new SimulatedFeedbin()
    expect(feedbin.subscribe('feed-0')).toMatchObject({ status: 302, remoteId: 'feed#1' })
    expect(feedbin.subscribe('broken')).toEqual({ status: 404 })
    expect(feedbin.untag('feed#1', 99)).toEqual({ status: 403 })
  })

  it('merges folders without a word, so the adapter refuses first', () => {
    const feedbin = new SimulatedFeedbin()
    expect(feedbin.renameFolder('A', 'B')).toEqual({ status: 200 })
    expect(feedbin.list().folders.map((f) => f.name)).toEqual(['B'])
    const { edit } = service({ service: 'feedbin' })
    expect(edit({ kind: 'rename-folder', folder: { name: 'A' }, name: 'B' })).toEqual({
      kind: 'refused',
      code: 'sync-folder-exists'
    })
  })

  it('refuses a move out of a folder the reader wasn’t asked about', () => {
    const { edit, idOf, foldersOf } = service({ service: 'feedbin' })
    const move = { kind: 'edit-feed', remoteId: idOf('feed-1'), folder: { name: 'C' } } as const
    expect(edit({ ...move, leaves: ['A'] })).toMatchObject({ code: 'sync-folders-changed' })
    expect(foldersOf('feed-1')).toEqual(['A', 'B'])
    expect(edit({ ...move, leaves: ['A', 'B'] })).toEqual({ kind: 'done' })
    expect(foldersOf('feed-1')).toEqual(['C'])
  })
})

describe('simulated Miniflux', () => {
  it('deletes a folder’s feeds with it, and answers 500 for a feed found behind a redirect', () => {
    const miniflux = new SimulatedMiniflux()
    miniflux.deleteFolder('1')
    expect(miniflux.list().feeds.map((f) => f.url)).toEqual(['feed-2', 'feed-3'])
    expect(miniflux.violations).toHaveLength(1)
    expect(miniflux.subscribe('moved', '2').status).toBe(201)
    expect(miniflux.subscribe('moved', '2').status).toBe(500)
    expect(miniflux.subscribe('feed-2', '2').status).toBe(400)
  })

  it('keeps a folder when a feed appears in it just before the delete', () => {
    const { edit, service: miniflux } = service({ service: 'miniflux' })
    let reads = 0
    const send: Send = (request, run) => {
      if (request.name === 'read folder' && ++reads === 2)
        (miniflux as SimulatedMiniflux).subscribe('late', '1')
      return run()
    }
    const folder = { remote: '1', name: 'A' }
    expect(edit({ kind: 'delete-folder', folder, to: { remote: '2', name: 'B' } }, send)).toEqual({
      kind: 'refused',
      code: 'sync-folder-kept',
      partly: true
    })
    expect(miniflux.violations).toEqual([])
    expect(miniflux.list().feeds).toHaveLength(5)
  })
})

describe('simulated FreshRSS', () => {
  it('says 200 to a feed it has or can’t read, and takes a json address unchecked', () => {
    const freshrss = new SimulatedFreshRss()
    expect(freshrss.subscribe('feed-0')).toEqual({ status: 200 })
    expect(freshrss.subscribe('broken')).toEqual({ status: 200 })
    expect(freshrss.subscribe('broken-json').remoteId).toBeDefined()
  })

  it('says OK to a taken name on an old server and does nothing', () => {
    expect(new SimulatedFreshRss('current').renameFolder('A', 'B')).toEqual({ status: 400 })
    const old = new SimulatedFreshRss('old')
    expect(old.renameFolder('A', 'B')).toEqual({ status: 200 })
    expect(old.list().folders.map((f) => f.name)).toContain('A')
  })

  it.each(['current', 'old', 'old-translated'] as const)(
    'keeps its default folder’s name on a %s server, with nothing hidden left behind',
    (version) => {
      const { edit, service: freshrss } = service({ service: 'freshrss', version })
      const folder = { remote: DEFAULT_FOLDER, name: DEFAULT_FOLDER }
      const { kind } = edit({ kind: 'rename-folder', folder, name: 'Mine' })
      expect(kind).toBe('refused')
      expect(freshrss.hiddenDamage()).toBeNull()
    }
  )
})

describe('the random reader', () => {
  const queue: QueueUnderTest = { ...view, ...wishes, ...settle }

  it('does the same for the same seed, and something else for another', () => {
    expect(sequenceFrom(7)).toEqual(sequenceFrom(7))
    expect(sequenceFrom(7)).not.toEqual(sequenceFrom(8))
    const [one, two] = [1, 2].map(() => runSequence(queue, { service: 'feedbin' }, sequenceFrom(7)))
    expect(one.log).toEqual(two.log)
  })

  const unmarked = (state: wishes.QueueState): wishes.QueueState => ({
    ...state,
    edits: state.edits.map((e) =>
      e.subject === 'folder' && e.sent?.status === 'unknown' ? { ...e, sent: undefined } : e
    )
  })

  it.each<[string, Partial<QueueUnderTest>]>([
    [
      'takes a lost answer for a failure',
      {
        settleAnswer: (state, id, answer) =>
          settle.settleAnswer(
            state,
            id,
            answer.kind === 'lost' ? { kind: 'stopped', cause: 'unavailable' } : answer
          )
      }
    ],
    [
      'forgets a change once it is accepted, before a list shows it',
      {
        settleAnswer: (state, id, answer) =>
          settle
            .settleAnswer(state, id, answer)
            .filter((e) => answer.kind !== 'done' || e.id !== id || e.due)
      }
    ],
    [
      'never gives up',
      {
        settleList: (state, list) =>
          settle.settleList({ ...state, edits: state.edits.map((e) => ({ ...e, tries: 0 })) }, list)
      }
    ],
    ['sends feeds to a folder nobody confirmed', { nextEdit: (s) => settle.nextEdit(unmarked(s)) }],
    [
      'undoes only the row itself',
      {
        undoWish: ({ edits }, id) => ({ ok: true, edits: edits.filter((e) => e.id !== id) })
      }
    ]
    // Thousands of sequences: on a slow machine that takes longer than the usual limit.
  ])('catches a queue that %s, and says how to play it again', { timeout: 60_000 }, (_, broken) => {
    const setups: ServiceSetup[] = [{ service: 'miniflux' }, { service: 'feedbin' }]
    const failure = setups
      .map((setup) => firstFailure({ ...queue, ...broken }, setup, 3000))
      .find((found) => found !== null)
    expect(failure).toMatch(/^seed \d+ on \{"service":"\w+"\}: .+\nshortest: \[\{/)
  })
})
