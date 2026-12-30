import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_RULES, type Rule } from '@shared/rules'
import type { SyncAccount } from '@shared/types'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend, type LibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { PREVIEW_DAYS, useRulesStore } from '@/stores/rules'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import RulesSettings from './RulesSettings.vue'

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
let page: VueWrapper
beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  backend = await sampleLibraryBackend()
  await useLibraryStore().init(backend)
})
afterEach(() => {
  page.unmount()
  document.body.innerHTML = ''
})

async function open(...saved: Rule[]): Promise<void> {
  for (const r of saved) await backend.saveRule(r)
  page = mount(RulesSettings, { attachTo: document.body })
  await flushPromises()
}
const $ = <T extends HTMLElement = HTMLElement>(selector: string): T | null =>
  document.querySelector<T>(selector)
const text = (selector: string): string => ($(selector)?.textContent ?? '').replace(/\s+/g, ' ')
async function click(selector: string): Promise<void> {
  $(selector)!.click()
  await flushPromises()
}
async function type(value: string, place = 0): Promise<void> {
  const input = document.querySelectorAll<HTMLInputElement>('[data-condition-value]')[place]
  input.value = value
  input.dispatchEvent(new Event('input'))
  await flushPromises()
}
async function submit(): Promise<void> {
  $('[role=dialog] form')!.dispatchEvent(new Event('submit', { cancelable: true }))
  await flushPromises()
}
/** Opens a row's menu and picks from it. */
async function menu(action: string): Promise<void> {
  $('[data-rule-menu]')!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
  )
  await flushPromises()
  await click(`[data-action="${action}"]`)
}

describe('RulesSettings', () => {
  it('explains rules when there are none', async () => {
    await open()
    expect(page.text()).toContain('No rules yet')
    expect(page.findAll('[data-action="new-rule"]')).toHaveLength(1)
  })

  it('says each rule as a sentence, with where it applies and what it hides', async () => {
    const [feed] = useLibraryStore().lib.feeds
    await open(
      rule(),
      rule({
        id: 'named',
        name: 'Quiet',
        action: 'read',
        match: 'any',
        feedIds: [feed.id],
        conditions: ['a', 'b', 'c', 'd', 'e'].map((value) => ({
          field: 'author',
          test: 'contains',
          value
        })),
        createdAt: '2026-12-02T00:00:00.000Z'
      })
    )
    expect(text('[data-rule=r]')).toContain('Hide when the title has “grid”')
    expect(text('[data-rule=r]')).toMatch(/Every feed ?· ?1 hidden/)
    const named = text('[data-rule=named]')
    expect(named).toContain('Quiet')
    expect(named).toContain(
      'Mark as read when the author contains “a”, the author contains “b”, the author contains “c”, or 2 more'
    )
    expect(named).toMatch(new RegExp(`${feed.title} ?· ?New articles only`))
    expect($('[data-rule=r] [role=switch]')!.getAttribute('aria-label')).toBe(
      'the title has “grid”'
    )
  })

  it('opens what a rule hides, and turns the rule off', async () => {
    await open(rule())
    await click('[data-action="show-hidden"]')
    expect(useUiStore().source).toEqual({ kind: 'hidden', ruleId: 'r' })
    await click('[data-rule=r] [role=switch]')
    expect((await backend.rules())[0].rule.enabled).toBe(false)
    expect($('[data-action="show-hidden"]')).toBeNull()
  })

  it('says when a rule’s feeds are gone, and turns it on again once it has feeds', async () => {
    const [feed] = useLibraryStore().lib.feeds
    await open(rule({ enabled: false, feedIds: [] }))
    expect(text('[data-rule=r]')).toContain('Its feeds are gone.')
    expect($<HTMLButtonElement>('[data-rule=r] [role=switch]')!.disabled).toBe(true)
    await click('[data-action="choose-where"]')
    await submit()
    expect(text('#rule-feeds-error')).toContain('Choose at least one feed.')
    await click('[data-pick-feeds]')
    await click(`[data-pick-feed="${feed.id}"]`)
    await submit()
    expect((await backend.rules())[0].rule).toMatchObject({ enabled: true, feedIds: [feed.id] })
  })

  it('asks before deleting, says how many come back, and moves the focus on', async () => {
    await open(rule())
    await menu('delete-rule')
    expect(text('[role=alertdialog]')).toContain('The 1 article it hides comes back')
    await click('[data-action="confirm"]')
    await flushPromises()
    expect(await backend.rules()).toEqual([])
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute('data-action')).toBe('new-rule')
    )
  })

  it('offers no more rules than Raven keeps', async () => {
    await open(
      ...Array.from({ length: MAX_RULES }, (_, i) => rule({ id: `r${i}`, enabled: false }))
    )
    expect($<HTMLButtonElement>('[data-action="new-rule"]')!.disabled).toBe(true)
    expect(page.text()).toContain(`You have ${MAX_RULES} rules`)
  })
})

describe('the rule editor', () => {
  const preview = (): string => text('[data-rule-preview]')
  const later = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
  }
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }))
  afterEach(() => vi.useRealTimers())

  const answer = (matched: number, total: number): void =>
    void vi.spyOn(backend, 'previewRule').mockResolvedValue({
      matched,
      total,
      samples: matched
        ? [{ id: 'x', feedId: useLibraryStore().lib.feeds[0].id, title: 'A sample' }]
        : []
    })

  it('makes a rule that hides by a word in the title, in every feed', async () => {
    await open()
    await click('[data-action="new-rule"]')
    await type('  grid ')
    await submit()
    const [{ rule: made, hidden }] = await backend.rules()
    expect(made).toMatchObject(rule({ id: made.id, createdAt: made.createdAt }))
    expect(hidden).toBe(1)
    expect(useRulesStore().rows).toHaveLength(1)
    await vi.waitFor(() => expect($('[role=dialog][data-state=open]')).toBeNull())
  })

  it('previews 300 ms after typing stops, for the last thing typed', async () => {
    await open()
    answer(3, 40)
    await click('[data-action="new-rule"]')
    expect(preview()).toContain('Write a word or phrase to see')
    await type('gr')
    await vi.advanceTimersByTimeAsync(200)
    await type('grid')
    expect(preview()).toContain('Checking recent articles…')
    expect(backend.previewRule).not.toHaveBeenCalled()
    await later()
    expect(backend.previewRule).toHaveBeenCalledTimes(1)
    const [asked, since] = vi.mocked(backend.previewRule).mock.calls[0]
    expect(asked.conditions).toEqual([{ field: 'title', test: 'word', value: 'grid' }])
    expect(Date.now() - Date.parse(since)).toBeLessThanOrEqual(PREVIEW_DAYS * 86_400_000 + 1000)
    expect(preview()).toContain('Matches 3 of 40 articles from the last 7 days')
    expect(preview()).toContain('A sample')
    expect($('[data-over-half]')).toBeNull()
  })

  it('drops an answer that comes after the rule changed', async () => {
    await open()
    const answers: ((matched: number) => void)[] = []
    vi.spyOn(backend, 'previewRule').mockImplementation(
      () =>
        new Promise((resolve) =>
          answers.push((matched) => resolve({ matched, total: 40, samples: [] }))
        )
    )
    await click('[data-action="new-rule"]')
    await type('a')
    await later()
    await type('ab')
    await later()
    answers[1](2)
    await flushPromises()
    answers[0](9)
    await flushPromises()
    expect(preview()).toContain('Matches 2 of 40')
  })

  it('cautions over half, and says when nothing matches or the check fails', async () => {
    await open()
    await click('[data-action="new-rule"]')
    const shows = async (word: string): Promise<string> => {
      await type(word)
      await later()
      return preview()
    }
    answer(21, 40)
    expect(await shows('a')).toContain('That’s more than half of them.')
    answer(20, 40)
    expect(await shows('b')).not.toContain('more than half')
    answer(0, 40)
    expect(await shows('c')).toContain('Nothing matches in the last 7 days')
    answer(0, 0)
    expect(await shows('d')).toContain('There are no articles from the last 7 days to check')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(backend, 'previewRule').mockRejectedValue(new Error('gone'))
    expect(await shows('e')).toContain('Raven couldn’t check your articles.')
  })

  it('points out an empty condition only when saving is tried', async () => {
    await open()
    await click('[data-action="new-rule"]')
    await type('grid')
    expect($('[data-action="remove-condition"]')).toBeNull()
    await click('[data-action="add-condition"]')
    expect($('[data-rule-match]')).not.toBeNull()
    expect($('[role=dialog] [role=alert]')).toBeNull()
    await submit()
    expect(text('[role=dialog] [role=alert]')).toContain('Write a word or phrase.')
    expect(await backend.rules()).toEqual([])
    expect(document.activeElement).toBe(document.querySelectorAll('[data-condition-value]')[1])
    document.querySelectorAll<HTMLElement>('[data-action="remove-condition"]')[1].click()
    await flushPromises()
    expect($('[data-rule-match]')).toBeNull()
    await submit()
    expect(await backend.rules()).toHaveLength(1)
  })

  it('edits a rule in place, and keeps one that is off off', async () => {
    const saved = rule({ name: 'Mine', enabled: false, action: 'favourite' })
    await open(saved)
    await menu('edit-rule')
    expect(text('[role=dialog]')).toContain('New articles only.')
    expect(text('[role=dialog]')).not.toContain('synced accounts')
    await type('grids')
    await submit()
    expect((await backend.rules()).map((r) => r.rule)).toEqual([
      { ...saved, conditions: [{ field: 'title', test: 'word', value: 'grids' }] }
    ])
  })

  it('stays open with what was written when it can’t be saved', async () => {
    await open()
    await click('[data-action="new-rule"]')
    await type('grid')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(backend, 'saveRule').mockRejectedValue(new Error('disk full'))
    await submit()
    expect($<HTMLInputElement>('[role=dialog] [data-condition-value]')!.value).toBe('grid')
  })

  it('says that hiding stays in Raven once there is a synced account', async () => {
    useSettingsStore().state.accounts.push({
      id: 'miniflux-x',
      service: 'miniflux',
      serverUrl: 'https://news.example.com',
      username: '',
      hasSecret: true,
      addedAt: '2026-11-29T09:00:00Z'
    } as SyncAccount)
    await open()
    await click('[data-action="new-rule"]')
    expect(text('#rule-action-help')).toContain('articles are hidden only in Raven')
  })

  it('ticks a folder’s feeds, and filters them', async () => {
    await open(rule({ feedIds: ['x-gone'] }))
    await menu('edit-rule')
    await click('[data-pick-feeds]')
    const { folders, feeds } = useLibraryStore().lib
    const folder = folders.find((f) => feeds.filter((x) => x.folderId === f.id).length > 1)!
    const inside = feeds.filter((f) => f.folderId === folder.id).map((f) => f.id)
    await click(`[data-pick-folder="${folder.id}"]`)
    await click(`[data-pick-feed="${inside[0]}"]`)
    expect($(`[data-pick-folder="${folder.id}"]`)!.getAttribute('data-state')).toBe('indeterminate')
    const filter = $<HTMLInputElement>('[data-slot=popover-content] input[type=search]')!
    filter.value = 'no such feed'
    filter.dispatchEvent(new Event('input'))
    await flushPromises()
    expect(text('[data-slot=popover-content]')).toContain('No feeds match.')
    await submit()
    expect((await backend.rules())[0].rule.feedIds?.sort()).toEqual(inside.slice(1).sort())
  })
})
