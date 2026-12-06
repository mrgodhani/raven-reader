import { describe, expect, it } from 'vitest'
import type { Feed, Folder, LibraryMeta } from '@shared/types'
import { diffMeta, isEmptyChange } from './metaDiff'

const folder = (id: string, name = id): Folder => ({ id, name })
const feed = (id: string, over: Partial<Feed> = {}): Feed => ({
  id,
  title: id,
  url: `https://${id}.example/feed`,
  siteUrl: `https://${id}.example`,
  folderId: null,
  color: '#000000',
  kind: 'article',
  status: 'ok',
  ...over
})
const meta = (folders: Folder[], feeds: Feed[]): LibraryMeta => ({ folders, feeds })

describe('diffMeta', () => {
  it('is empty when nothing changed', () => {
    const a = meta([folder('a')], [feed('f1')])
    const change = diffMeta(a, structuredClone(a))
    expect(isEmptyChange(change)).toBe(true)
  })

  it('reports added and edited folders and feeds as upserts', () => {
    const before = meta([folder('a')], [feed('f1'), feed('f2')])
    const after = meta(
      [folder('a', 'Renamed'), folder('b')],
      [feed('f1'), feed('f2', { folderId: 'b' }), feed('f3')]
    )
    const change = diffMeta(before, after)
    expect(change.upsertFolders.map((f) => f.id).sort()).toEqual(['a', 'b'])
    expect(change.upsertFeeds.map((f) => f.id).sort()).toEqual(['f2', 'f3'])
    expect(change.deleteFolderIds).toEqual([])
    expect(change.deleteFeedIds).toEqual([])
  })

  it('reports removed folders and feeds as deletes', () => {
    const before = meta([folder('a'), folder('b')], [feed('f1'), feed('f2')])
    const after = meta([folder('a')], [feed('f2')])
    expect(diffMeta(before, after)).toEqual({
      upsertFolders: [],
      deleteFolderIds: ['b'],
      upsertFeeds: [],
      deleteFeedIds: ['f1']
    })
  })

  it('sees a cleared optional field as a change', () => {
    const before = meta([], [feed('f1', { lastError: 'HTTP 500', status: 'error' })])
    const after = meta([], [feed('f1')])
    expect(diffMeta(before, after).upsertFeeds.map((f) => f.id)).toEqual(['f1'])
  })

  it('ignores key order', () => {
    const before = meta([], [feed('f1')])
    const reordered = { ...feed('f1') }
    const after = meta(
      [],
      [Object.fromEntries(Object.entries(reordered).reverse()) as unknown as Feed]
    )
    expect(isEmptyChange(diffMeta(before, after))).toBe(true)
  })
})
