import { describe, expect, it } from 'vitest'
import { MANAGE_RULES } from '../services'
import {
  listedFolder,
  newFolder,
  type Edit,
  type FeedEdit,
  type FeedWish,
  type FolderEdit,
  type FolderRef,
  type FolderWish,
  type ServiceList
} from './types'
import { namesInUse, viewOf, type QueueView } from './view'

const { feedbin, miniflux, freshrss } = MANAGE_RULES
const [tech, news, empty] = [listedFolder('Tech'), listedFolder('News'), listedFolder('Empty')]
const gadgets = newFolder('n1')

const feed = (n: number, ...folders: FolderRef[]): ServiceList['feeds'][number] => ({
  remoteId: String(n),
  title: `Feed ${n}`,
  url: `https://${n}.example/feed`,
  siteUrl: `https://${n}.example`,
  folders
})
const list: ServiceList = {
  feeds: [feed(1, tech), feed(2, tech, news), feed(3)],
  folders: [
    { ref: tech, name: 'Tech' },
    { ref: news, name: 'News' }
  ]
}
const withEmpty: ServiceList = {
  feeds: [feed(1, tech), feed(2, news)],
  folders: [...list.folders, { ref: empty, name: 'Empty' }]
}

const base = { due: true, lost: false, tries: 0 }
const feedEdit = (n: number, wish: FeedWish, more: Partial<FeedEdit> = {}): FeedEdit => ({
  ...base,
  id: `f${n}`,
  subject: 'feed',
  remoteId: String(n),
  url: `https://${n}.example/feed`,
  leaves: [],
  wish,
  ...more
})
const folderEdit = (
  ref: FolderRef,
  wish: FolderWish,
  more: Partial<FolderEdit> = {}
): FolderEdit => ({ ...base, id: `d${ref}`, subject: 'folder', ref, wish, ...more })
const follow = (url: string, wish: Partial<FeedWish> = {}): FeedEdit => ({
  ...base,
  id: url,
  subject: 'feed',
  url,
  leaves: [],
  wish: { kind: 'follow', ...wish } as FeedWish
})

const show = (view: QueueView | null): Record<string, unknown> => ({
  feeds: view?.feeds.map((f) => [f.title, f.state, f.folders]),
  folders: view?.folders.map((f) => f.name)
})

describe('viewOf', () => {
  it('has nothing to show without a list, whatever waits', () => {
    expect(viewOf(feedbin, null, [])).toBeNull()
    expect(viewOf(feedbin, null, [follow('https://x.example/')])).toBeNull()
  })

  it('is the list itself when nothing waits', () => {
    expect(viewOf(feedbin, list, [])).toEqual({
      feeds: list.feeds.map((f) => ({ ...f, state: 'listed' })),
      folders: list.folders
    })
  })

  it('shows a folder without feeds only where the service has them', () => {
    expect(viewOf(miniflux, withEmpty, [])?.folders).toEqual(withEmpty.folders)
    expect(viewOf(freshrss, withEmpty, [])?.folders).toEqual(list.folders)
  })

  it('shows renames and moves in the new place', () => {
    const edits = [
      feedEdit(1, { kind: 'edit', title: 'One', folder: news }),
      feedEdit(2, { kind: 'edit', folder: null }),
      folderEdit(news, { kind: 'name', name: 'Daily' })
    ]
    expect(show(viewOf(feedbin, list, edits))).toEqual({
      feeds: [
        ['One', 'listed', [news]],
        ['Feed 2', 'listed', []],
        ['Feed 3', 'listed', []]
      ],
      folders: ['Daily']
    })
  })

  it('hides a feed to be unsubscribed but keeps it, and a folder it alone was in goes', () => {
    const edits = [
      feedEdit(1, { kind: 'gone' }),
      feedEdit(2, { kind: 'gone', before: { kind: 'edit', title: 'Two' } })
    ]
    expect(show(viewOf(feedbin, list, edits))).toEqual({
      feeds: [
        ['Feed 1', 'hidden', []],
        ['Two', 'hidden', []],
        ['Feed 3', 'listed', []]
      ],
      folders: []
    })
  })

  it('lists a feed to be added, in its new folder', () => {
    const edits = [
      folderEdit(gadgets, { kind: 'name', name: 'Gadgets' }),
      follow('https://x.example/', { folder: gadgets }),
      follow('https://y.example/', { title: 'Y' })
    ]
    const view = viewOf(feedbin, list, edits)
    expect(view?.feeds.slice(3)).toEqual([
      {
        url: 'https://x.example/',
        title: 'https://x.example/',
        siteUrl: '',
        folders: [gadgets],
        state: 'to-add'
      },
      { url: 'https://y.example/', title: 'Y', siteUrl: '', folders: [], state: 'to-add' }
    ])
    expect(view?.folders).toContainEqual({ ref: gadgets, name: 'Gadgets' })
  })

  it('shows a feed followed again once, as the listed feed it still is', () => {
    const again = follow('https://1.example/feed', { folder: news })
    const edits: Edit[] = [{ ...again, sent: { wish: { kind: 'gone' }, status: 'accepted' } }]
    const view = viewOf(feedbin, list, edits)
    expect(view?.feeds).toHaveLength(3)
    expect(view?.feeds[0]).toMatchObject({ remoteId: '1', state: 'listed', folders: [news] })
  })

  it('takes a deleted folder’s feeds where the service will', () => {
    const gone = [folderEdit(tech, { kind: 'gone' })]
    expect(show(viewOf(feedbin, list, gone))).toEqual({
      feeds: [
        ['Feed 1', 'listed', []],
        ['Feed 2', 'listed', [news]],
        ['Feed 3', 'listed', []]
      ],
      folders: ['News']
    })
    const chain = [
      folderEdit(tech, { kind: 'gone', to: news }),
      folderEdit(news, { kind: 'gone', to: empty })
    ]
    expect(show(viewOf(miniflux, withEmpty, chain))).toEqual({
      feeds: [
        ['Feed 1', 'listed', [empty]],
        ['Feed 2', 'listed', [empty]]
      ],
      folders: ['Empty']
    })
  })

  it('ends on folder deletes that point at each other', () => {
    const loop = [
      folderEdit(tech, { kind: 'gone', to: news }),
      folderEdit(news, { kind: 'gone', to: tech })
    ]
    expect(viewOf(miniflux, withEmpty, loop)?.feeds.map((f) => f.folders)).toEqual([[], []])
  })

  it('leaves refused changes out', () => {
    const edits: Edit[] = [
      feedEdit(1, { kind: 'gone' }, { refused: 'sync-not-applied' }),
      folderEdit(tech, { kind: 'name', name: 'X' }, { refused: 'sync-folder-exists' }),
      { ...follow('https://x.example/'), refused: 'sync-feed-refused' }
    ]
    expect(viewOf(feedbin, list, edits)).toEqual(viewOf(feedbin, list, []))
  })

  it('leaves a feed where it is when the folder it should go to isn’t there any more', () => {
    const edits = [feedEdit(1, { kind: 'edit', folder: listedFolder('99') })]
    expect(viewOf(miniflux, withEmpty, edits)?.feeds[0].folders).toEqual([tech])
    // Where a folder is only its name, the move makes it again.
    expect(viewOf(feedbin, list, edits)?.folders).toContainEqual({
      ref: listedFolder('99'),
      name: '99'
    })
  })
})

describe('namesInUse', () => {
  const names = (...args: Parameters<typeof namesInUse>): Record<string, string[]> => {
    const { shown, listed } = namesInUse(...args)
    return { shown: [...shown].sort(), listed: [...listed].sort() }
  }

  it('tells the names shown from those only the service still has', () => {
    expect(names(feedbin, list, [])).toEqual({ shown: ['News', 'Tech'], listed: [] })
    expect(names(feedbin, list, [feedEdit(1, { kind: 'gone' }), feedEdit(2, { kind: 'gone' })]))
      // Nothing visible is in them now, but the service has both until the unsubscribes are sent.
      .toEqual({ shown: [], listed: ['News', 'Tech'] })
  })

  it('holds both names of a folder being renamed, and the name of one being deleted', () => {
    const edits = [
      folderEdit(tech, { kind: 'name', name: 'Gadgets' }),
      folderEdit(news, { kind: 'gone' })
    ]
    expect(names(feedbin, list, edits)).toEqual({ shown: ['Gadgets'], listed: ['News', 'Tech'] })
  })

  it('holds a name that was sent, until a list settles it', () => {
    const sent = { wish: { kind: 'name', name: 'Sent' } as const, status: 'unknown' as const }
    const edits = [folderEdit(tech, { kind: 'name', name: 'Newer' }, { sent })]
    expect(names(feedbin, list, edits).listed).toEqual(['Sent', 'Tech'])
  })

  it('counts a new folder before any feed is in it, but not a refused one', () => {
    const made = folderEdit(gadgets, { kind: 'name', name: 'Gadgets' })
    expect(names(feedbin, list, [made]).shown).toContain('Gadgets')
    const refused: Edit = { ...made, refused: 'sync-folder-name' }
    expect(names(feedbin, list, [refused]).shown).not.toContain('Gadgets')
  })

  it('leaves out one folder’s own names when asked', () => {
    const edits = [folderEdit(tech, { kind: 'name', name: 'Gadgets' })]
    expect(names(feedbin, list, edits, tech)).toEqual({ shown: ['News'], listed: [] })
  })
})
