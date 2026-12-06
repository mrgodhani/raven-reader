import { describe, expect, it } from 'vitest'
import { contractFixture, runBackendContract } from '@shared/backendContract'
import { createMemoryBackend } from './persist'
import { createMemoryLibrary } from './libraryBackend'
import type { LibraryState } from '@shared/types'

const seedFrom = (fixture: LibraryState) => () => structuredClone(fixture)
const TODAY = { from: '2026-11-29T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' }

runBackendContract('in-memory', (fixture) =>
  createMemoryLibrary({ storage: createMemoryBackend(), seed: seedFrom(fixture), debounceMs: 0 })
)

describe('in-memory library storage', () => {
  it('seeds a first launch once and keeps later changes', async () => {
    const storage = createMemoryBackend()
    const first = await createMemoryLibrary({
      storage,
      seed: seedFrom(contractFixture()),
      debounceMs: 0
    })
    await first.setRead(['f3:quiet'], true)
    await first.flush()

    // A second launch loads what was saved; its seed is ignored.
    const second = await createMemoryLibrary({
      storage,
      seed: seedFrom({ ...contractFixture(), articles: [], feeds: [], folders: [] }),
      debounceMs: 0
    })
    expect((await second.loadMeta()).feeds).toHaveLength(4)
    expect((await second.counts({ account: 'local', today: TODAY })).all).toBe(5)
  })

  it('persists feed and article changes made through the contract', async () => {
    const storage = createMemoryBackend()
    const first = await createMemoryLibrary({
      storage,
      seed: seedFrom(contractFixture()),
      debounceMs: 0
    })
    await first.applyMetaChange({
      upsertFolders: [],
      deleteFolderIds: [],
      upsertFeeds: [],
      deleteFeedIds: ['f3']
    })
    await first.flush()
    const second = await createMemoryLibrary({
      storage,
      seed: seedFrom(contractFixture()),
      debounceMs: 0
    })
    expect(await second.get('f3:news')).toBeNull()
  })

  it('hands out copies, so callers can’t change the stored library', async () => {
    const b = await createMemoryLibrary({
      storage: createMemoryBackend(),
      seed: seedFrom(contractFixture()),
      debounceMs: 0
    })
    const meta = await b.loadMeta()
    meta.feeds[0].title = 'Changed'
    const article = await b.get('f1:rust')
    if (article) article.title = 'Changed'
    expect((await b.loadMeta()).feeds[0].title).not.toBe('Changed')
    expect((await b.get('f1:rust'))?.title).toBe('Rust tooling update')
  })
})
