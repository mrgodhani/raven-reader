import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useAiStore } from '@/stores/ai'
import { useAiDigestStore } from '@/stores/aiDigest'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import {
  applyCatchUpPreview,
  parseCatchUpBack,
  parseCatchUpErrorParam,
  parseCatchUpParam,
  parseCatchUpSource,
  previewCatchUpBridge
} from './catchUpPreview'

describe('parseCatchUpParam', () => {
  it.each([
    'loading',
    'streaming',
    'done',
    'stopped',
    'error',
    'truncated',
    'uncited',
    'stale',
    'nothing'
  ])('accepts %s', (state) => {
    expect(parseCatchUpParam(`?theme=dark&catchup=${state}`)).toBe(state)
  })

  it.each(['?catchup=', '?catchup=Done', '?catchup=bogus', '?theme=dark', ''])(
    'ignores %j',
    (search) => {
      expect(parseCatchUpParam(search)).toBeNull()
    }
  )
})

describe('parseCatchUpSource', () => {
  it.each([
    ['all', { kind: 'all' }],
    ['today', { kind: 'today' }],
    ['favourites', { kind: 'favourites' }],
    ['folder:news', { kind: 'folder', id: 'news' }],
    ['feed:abc:def', { kind: 'feed', id: 'abc:def' }]
  ])('reads %s', (value, expected) => {
    expect(parseCatchUpSource(`?source=${encodeURIComponent(value)}`)).toEqual(expected)
  })

  it.each(['folder:', 'feed:', 'folder', 'tag:x', 'ALL', 'all:1', ''])('ignores %j', (value) => {
    expect(parseCatchUpSource(`?source=${encodeURIComponent(value)}`)).toBeNull()
  })

  it('is null without the parameter', () => {
    expect(parseCatchUpSource('?catchup=done')).toBeNull()
  })
})

describe('parseCatchUpErrorParam', () => {
  it.each(['ai-quota', 'ai-no-key', 'ai-auth', 'check-failed', 'save-failed'])(
    'accepts %s',
    (code) => {
      expect(parseCatchUpErrorParam(`?catchup=error&catchuperror=${code}`)).toBe(code)
    }
  )

  it.each(['http', 'timeout', 'bogus', ''])('falls back to ai-overloaded for %j', (code) => {
    expect(parseCatchUpErrorParam(`?catchup=error&catchuperror=${code}`)).toBe('ai-overloaded')
  })

  it('defaults to ai-overloaded', () => {
    expect(parseCatchUpErrorParam('?catchup=error')).toBe('ai-overloaded')
  })
})

describe('parseCatchUpBack', () => {
  it('is true for 1 only', () => {
    expect(parseCatchUpBack('?catchupback=1')).toBe(true)
    expect(parseCatchUpBack('?catchupback=true')).toBe(false)
    expect(parseCatchUpBack('?catchupback=0')).toBe(false)
    expect(parseCatchUpBack('')).toBe(false)
  })
})

describe('previewCatchUpBridge', () => {
  it('reports an enabled provider with a key and sends nothing on start', async () => {
    const bridge = previewCatchUpBridge({ model: 'm', record: null })
    const status = await bridge.status()
    expect(status).toMatchObject({ enabled: true, provider: 'anthropic', model: 'm' })
    expect(status.hasKey.anthropic).toBe(true)
    expect(await bridge.digestLatest({ account: 'local', source: { kind: 'all' } })).toBeNull()
  })
})

describe('applyCatchUpPreview', () => {
  let pinia: Pinia

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    await useSettingsStore(pinia).init(createMemoryBackend())
    await useLibraryStore(pinia).init(await sampleLibraryBackend())
  })

  const run = async (search: string) => {
    await applyCatchUpPreview(pinia, search, 'claude-sonnet-demo')
    await flushPromises()
    const ui = useUiStore(pinia)
    const digest = useAiDigestStore(pinia)
    return { ui, digest, state: digest.stateByKey(ui.catchUpKey ?? '') }
  }

  it('does nothing without a catchup state', async () => {
    const { ui } = await run('?theme=dark')
    expect(ui.catchUp).toBeNull()
  })

  it('done: opens a saved briefing without a request', async () => {
    const start = vi.spyOn(useAiStore(pinia), 'start')
    const { ui, state } = await run('?catchup=done')
    expect(ui.catchUp).toEqual({ kind: 'all' })
    expect(ui.catchUpKey).toBeTruthy()
    expect(state.phase).toBe('done')
    expect(start).not.toHaveBeenCalled()
    expect(state.items.length).toBeGreaterThan(3)
    expect(state.newer).toBe(0)
    expect(state.sent).toBe(state.total)
    expect(state.items.some((i) => i.missing)).toBe(false)
  })

  it('loading: has the table and no text', async () => {
    const { state } = await run('?catchup=loading')
    expect(state.phase).toBe('loading')
    expect(state.items.length).toBeGreaterThan(3)
    expect(state.text).toBe('')
  })

  it('streaming: ends mid-line', async () => {
    const { state } = await run('?catchup=streaming')
    expect(state.phase).toBe('streaming')
    expect(state.text.length).toBeGreaterThan(20)
    expect(state.text.endsWith('\n')).toBe(false)
  })

  it('stopped: keeps the partial text', async () => {
    const { state } = await run('?catchup=stopped')
    expect(state.phase).toBe('stopped')
    expect(state.text.length).toBeGreaterThan(20)
  })

  it('error: uses the chosen code and keeps the partial text', async () => {
    const { state } = await run('?catchup=error&catchuperror=ai-quota')
    expect(state.phase).toBe('error')
    expect(state.error).toEqual({ code: 'ai-quota' })
    expect(state.text.length).toBeGreaterThan(0)
  })

  it('error: defaults to ai-overloaded', async () => {
    const { state } = await run('?catchup=error')
    expect(state.error).toEqual({ code: 'ai-overloaded' })
  })

  it('truncated: a saved, cut-short briefing', async () => {
    const { state } = await run('?catchup=truncated')
    expect(state.phase).toBe('done')
    expect(state.truncated).toBe(true)
  })

  it('uncited: cites nothing', async () => {
    const { state, digest, ui } = await run('?catchup=uncited')
    expect(state.phase).toBe('done')
    expect(state.text).not.toMatch(/\[\d+\]/)
    expect(digest.uncoveredItems(ui.catchUpKey!)).toHaveLength(state.items.length)
  })

  it('stale: a day old, newer articles, capped, one item missing', async () => {
    const { state } = await run('?catchup=stale')
    expect(state.newer).toBe(3)
    expect(state.total).toBeGreaterThan(state.sent)
    expect(state.items.filter((i) => i.missing)).toHaveLength(1)
    expect(Date.now() - Date.parse(state.createdAt!)).toBeGreaterThan(20 * 3_600_000)
  })

  it('nothing: an empty briefing', async () => {
    const { state } = await run('?catchup=nothing')
    expect(state.phase).toBe('empty')
    expect(state.items).toHaveLength(0)
  })

  it('source picks the source first', async () => {
    const { ui } = await run('?catchup=done&source=favourites')
    expect(ui.catchUp).toEqual({ kind: 'favourites' })
  })

  it('ignores a malformed source', async () => {
    const { ui } = await run('?catchup=done&source=folder:')
    expect(ui.catchUp).toEqual({ kind: 'all' })
  })

  it('catchupback=1 opens the first cited article with Back to catch-up', async () => {
    const { ui, state } = await run('?catchup=done&catchupback=1')
    expect(ui.selectedId).toBe(state.items.find((i) => i.n === 1)!.id)
    expect(ui.returnToCatchUp).toBe(true)
  })

  it('catchupback=1 is ignored for a state with no table', async () => {
    const { ui } = await run('?catchup=nothing&catchupback=1')
    expect(ui.selectedId).toBeNull()
    expect(ui.returnToCatchUp).toBe(false)
  })
})
