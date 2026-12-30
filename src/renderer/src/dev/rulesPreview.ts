// The `?rules=` preview: Settings › Rules on a library of its own, so nothing is saved.
import type { Pinia } from 'pinia'
import type { Rule } from '@shared/rules'
import { createSampleLibrary } from '@shared/sample'
import { createMemoryLibrary } from '@/lib/libraryBackend'
import { createMemoryBackend } from '@/lib/persist'
import { useLibraryStore } from '@/stores/library'
import { useRulesStore } from '@/stores/rules'
import { useUiStore } from '@/stores/ui'

const STATES = ['none', 'list', 'hidden'] as const
export type RulesPreview = (typeof STATES)[number]

/** The state a `?rules=` value asks for, or null. */
export function parseRulesParam(search: string): RulesPreview | null {
  const value = new URLSearchParams(search).get('rules')
  return STATES.find((s) => s === value) ?? null
}

const demoRules = (feedId: string): Rule[] => {
  const base = { name: '', enabled: true, match: 'all', feedIds: null } as const
  const rules: Omit<Rule, 'createdAt'>[] = [
    {
      ...base,
      id: 'demo-hide',
      action: 'hide',
      conditions: [{ field: 'title', test: 'word', value: 'grid' }]
    },
    {
      ...base,
      id: 'demo-named',
      name: 'Studio notes I skip',
      match: 'any',
      action: 'hide',
      conditions: [
        { field: 'title', test: 'contains', value: 'studio' },
        { field: 'text', test: 'word', value: 'desk' }
      ]
    },
    {
      ...base,
      id: 'demo-read',
      action: 'read',
      feedIds: [feedId],
      conditions: [{ field: 'title', test: 'word', value: 'weather report' }]
    },
    {
      ...base,
      id: 'demo-favourite',
      enabled: false,
      action: 'favourite',
      conditions: [{ field: 'author', test: 'word', value: 'Ada' }]
    },
    {
      ...base,
      id: 'demo-gone',
      enabled: false,
      action: 'hide',
      feedIds: [],
      conditions: [{ field: 'title', test: 'word', value: 'sponsored' }]
    }
  ]
  return rules.map((rule, i) => ({ ...rule, createdAt: `2026-12-0${i + 1}T09:00:00.000Z` }))
}

/** The sample library with its newest articles moved to today, so the editor finds some. */
function recentSample(): ReturnType<typeof createSampleLibrary> {
  const sample = createSampleLibrary()
  const newest = Math.max(...sample.articles.map((a) => Date.parse(a.publishedAt)))
  const shift = Date.now() - 3_600_000 - newest
  return {
    ...sample,
    articles: sample.articles.map((a) => ({
      ...a,
      publishedAt: new Date(Date.parse(a.publishedAt) + shift).toISOString()
    }))
  }
}

export async function applyRulesPreview(pinia: Pinia, search: string): Promise<void> {
  const state = parseRulesParam(search)
  if (!state) return
  const library = useLibraryStore(pinia)
  const backend = await createMemoryLibrary({
    storage: createMemoryBackend(),
    seed: recentSample,
    debounceMs: 0
  })
  await library.init(backend)
  if (state === 'none') return
  for (const rule of demoRules(library.lib.feeds[0].id)) await backend.saveRule(rule)
  library.articlesChanged()
  await useRulesStore(pinia).load()
  if (state === 'hidden') useUiStore(pinia).showHidden('demo-hide')
}
