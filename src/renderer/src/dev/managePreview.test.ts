import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useAccounts } from '@/composables/useAccounts'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { MANAGE_RULES, SERVICES } from '@shared/sync/services'
import { parseEditsParam, parseServiceParam, previewEdits } from './managePreview'
import { applyPreviewParams, restoreAdapters } from './preview'

const real = { ...SERVICES }

async function open(search: string): Promise<void> {
  const pinia = createPinia()
  setActivePinia(pinia)
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
  await applyPreviewParams(pinia, search)
  await useSyncStore().init()
}

beforeEach(() => restoreAdapters())
afterEach(() => restoreAdapters())

it('reads the state and the service, and ignores anything else', () => {
  expect(parseEditsParam('?edits=refused')).toBe('refused')
  expect(parseEditsParam('?edits=other')).toBeNull()
  expect(parseServiceParam('?service=feedbin')).toBe('feedbin')
  expect(parseServiceParam('?service=other')).toBe('miniflux')
})

describe('?edits=', () => {
  it('opens a manageable account with its own feeds, and lists its waiting changes', async () => {
    await open('?edits=waiting&view=settings&section=feeds&filter=waiting')
    const { canManage, current } = useAccounts()
    expect([current.value.id, canManage.value]).toEqual(['miniflux-demo', true])
    expect(useSyncStore().statusOf('miniflux-demo')).toMatchObject({ waitingEdits: 6 })
    const library = useLibraryStore()
    expect(library.view.feeds.map((f) => f.title)).not.toContain('Ars Technica')
    expect(library.lib.feeds.filter((f) => f.hidden)).toHaveLength(1)
    expect(library.counts.all).toBeGreaterThan(0)
    expect(useUiStore().feedsFilter).toBe('waiting')
  })

  it('answers changes in the state asked for, and drops one that is taken back', async () => {
    await open('?edits=several&service=feedbin')
    const move = { kind: 'edit-feed', feedId: 'feedbin-demo:f:1', folder: null } as const
    const asked = await bridge().sync.edit('feedbin-demo', [move])
    expect(asked.kind).toBe('ask-folders')
    const agreed = [{ ...move, leaves: ['Design', 'Reading list'] }]
    expect(await bridge().sync.edit('feedbin-demo', agreed)).toMatchObject({ kind: 'made' })

    await open('?edits=waiting')
    await useSyncStore().undoEdit('miniflux-demo', 'edit-rename')
    expect(useSyncStore().statusOf('miniflux-demo')?.waitingEdits).toBe(5)
  })

  it('shows an account that hasn’t been read yet as not manageable', async () => {
    await open('?edits=aftersync&service=freshrss')
    expect(useAccounts().management.value.state).toBe('after-sync')
  })

  it('keeps the last sync’s problem, and the real rules once it is over', async () => {
    await open('?edits=waiting&sync=failed&syncerror=network')
    const status = useSyncStore().statusOf('miniflux-demo')
    expect(status).toMatchObject({ phase: 'failed', error: { code: 'network' } })
    restoreAdapters()
    expect(SERVICES).toEqual(real)
  })
})

it('lists only what a service can have', () => {
  const kinds = (service: 'miniflux' | 'feedbin'): string[] =>
    previewEdits('waiting', `${service}-demo`, MANAGE_RULES[service]).map((e) => e.change)
  expect(kinds('miniflux')).toContain('create')
  expect(kinds('feedbin')).not.toContain('create')
})
