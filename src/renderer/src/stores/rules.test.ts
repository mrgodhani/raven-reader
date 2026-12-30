import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Rule } from '@shared/rules'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend, type LibraryBackend } from '@/lib/sampleBackend'
import { useArticleListStore } from './articleList'
import { useLibraryStore } from './library'
import { useRulesStore } from './rules'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

const rule = (over: Partial<Rule> = {}): Rule => ({
  id: 'r',
  name: '',
  enabled: true,
  match: 'all',
  action: 'hide',
  conditions: [{ field: 'title', test: 'word', value: 'grid' }],
  feedIds: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over
})

let backend: LibraryBackend
beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  useSettingsStore().state.unreadOnly = false
  backend = await sampleLibraryBackend()
  await useLibraryStore().init(backend)
})

const titles = async (): Promise<string[]> => {
  await flushPromises()
  await useArticleListStore().whenIdle()
  return useArticleListStore().visible.map((a) => a.title)
}
const GRID = 'A grid system for people who hate grid systems'

describe('rules store', () => {
  it('saving a rule updates the open list and the counts, and turning it off undoes both', async () => {
    const rules = useRulesStore()
    const library = useLibraryStore()
    expect(await titles()).toContain(GRID)
    const all = library.counts.all

    expect(await rules.save(rule())).toBe(true)
    expect(rules.rows).toEqual([{ rule: rule(), hidden: 1 }])
    expect(await titles()).not.toContain(GRID)
    await library.settled()
    expect(library.counts.all).toBe(all - 1)

    await rules.setEnabled('r', false)
    expect(await titles()).toContain(GRID)
    await library.settled()
    expect(library.counts.all).toBe(all)
  })

  it('moves the switch at once, and back when it can’t be saved', async () => {
    const rules = useRulesStore()
    await rules.save(rule())
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(backend, 'saveRule').mockRejectedValue(new Error('disk full'))
    const done = rules.setEnabled('r', false)
    expect(rules.rows[0].rule.enabled).toBe(false)
    expect(await done).toBe(false)
    expect(rules.rows[0].rule.enabled).toBe(true)
  })

  it('lists everything a rule hides, read or not, until the rule hides nothing', async () => {
    const rules = useRulesStore()
    const ui = useUiStore()
    await rules.save(rule())
    ui.view = 'settings'
    useSettingsStore().state.unreadOnly = true
    ui.showHidden('r')
    expect(ui.view).toBe('reader')
    expect(await titles()).toEqual([GRID])
    expect(useLibraryStore().unreadCount(ui.source)).toBe(0)
    const [{ id }] = useArticleListStore().visible

    useLibraryStore().setRead(id, true)
    expect(await titles()).toEqual([GRID])
    useLibraryStore().toggleFavourite(id)
    expect(await titles()).toEqual([])

    await rules.setEnabled('r', false)
    expect(ui.source).toEqual({ kind: 'all' })
  })

  it('leaves the hidden list with its rule, and stays on it in another account', async () => {
    const rules = useRulesStore()
    const ui = useUiStore()
    await rules.save(rule())
    ui.showHidden('r')
    ui.switchAccount('miniflux-x')
    expect(ui.source).toEqual({ kind: 'hidden', ruleId: 'r' })
    await rules.remove('r')
    expect(rules.rows).toEqual([])
    expect(ui.source).toEqual({ kind: 'all' })
  })

  it('keeps the open article open when a rule hides it', async () => {
    const ui = useUiStore()
    await titles()
    const { id } = useArticleListStore().visible.find((a) => a.title === GRID)!
    ui.openArticle(id)
    await useRulesStore().save(rule())
    expect(await titles()).not.toContain(GRID)
    expect(ui.selectedId).toBe(id)
  })
})
