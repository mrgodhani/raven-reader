import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useArticleListStore } from '@/stores/articleList'
import { useRulesStore } from '@/stores/rules'
import { useUiStore } from '@/stores/ui'
import { applyRulesPreview, parseRulesParam } from './rulesPreview'

describe('?rules=', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('reads a known state only', () => {
    expect(parseRulesParam('?rules=list')).toBe('list')
    expect(parseRulesParam('?rules=other')).toBeNull()
    expect(parseRulesParam('')).toBeNull()
  })

  it('opens a list of rules, or what the first one hides', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    await applyRulesPreview(pinia, '?rules=hidden')
    expect(useRulesStore().rows).toHaveLength(5)
    expect(useUiStore().source).toEqual({ kind: 'hidden', ruleId: 'demo-hide' })
    await useArticleListStore().whenIdle()
    expect(useArticleListStore().visible.length).toBeGreaterThan(0)
  })

  it('starts without rules', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    await applyRulesPreview(pinia, '?rules=none')
    await useRulesStore().load()
    expect(useRulesStore().rows).toEqual([])
  })
})
