import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import type { Rule, RulePreview, RuleRow } from '@shared/rules'
import { useLibraryStore } from './library'
import { useUiStore } from './ui'

/** How far back the editor tries a rule. */
export const PREVIEW_DAYS = 7

/** The reader's rules, as Settings › Rules and the hidden list show them. */
export const useRulesStore = defineStore('rules', () => {
  const library = useLibraryStore()
  const ui = useUiStore()

  const rows = shallowRef<RuleRow[]>([])
  /** False until they have been read once, so an empty list isn't shown before then. */
  const loaded = ref(false)
  const byId = computed(() => new Map(rows.value.map((row) => [row.rule.id, row])))
  let latest: Promise<void> = Promise.resolve()

  /** Resolves once the newest read is shown, also for a call that a later one overtook. */
  function load(): Promise<void> {
    const mine: Promise<void> = library
      .run((b) => b.rules())
      .then((fresh) => {
        if (mine !== latest) return latest
        if (!fresh) return undefined
        rows.value = fresh
        loaded.value = true
        return undefined
      })
    latest = mine
    return mine
  }

  /** The hidden list of a rule that hides nothing any more has nothing to show. */
  function leaveHiddenList(id: string): void {
    if (ui.source.kind === 'hidden' && ui.source.ruleId === id) ui.selectSource({ kind: 'all' })
  }

  /** Resolves false when it couldn't be saved, which the reader has then been told. */
  async function save(rule: Rule): Promise<boolean> {
    const isSaved = await library.run((b) => b.saveRule(rule).then(() => true))
    if (isSaved) {
      if (!rule.enabled || rule.action !== 'hide') leaveHiddenList(rule.id)
      library.articlesChanged()
    }
    await load()
    return isSaved ?? false
  }

  /** Shows the switch moved at once; `save` reads back what is stored, so a failure undoes it. */
  function setEnabled(id: string, enabled: boolean): Promise<boolean> {
    const row = byId.value.get(id)
    if (!row) return Promise.resolve(false)
    const rule = { ...row.rule, enabled }
    rows.value = rows.value.map((r) => (r.rule.id === id ? { ...r, rule } : r))
    return save(rule)
  }

  async function remove(id: string): Promise<boolean> {
    const isDeleted = await library.run((b) => b.deleteRule(id).then(() => true))
    if (isDeleted) {
      leaveHiddenList(id)
      library.articlesChanged()
    }
    await load()
    return isDeleted ?? false
  }

  /** What the rule would catch of the last days' articles. Changes nothing. */
  function preview(rule: Rule): Promise<RulePreview> {
    const since = new Date(Date.now() - PREVIEW_DAYS * 86_400_000).toISOString()
    return library.previewRule(rule, since)
  }

  return { rows, loaded, byId, load, save, setEnabled, remove, preview }
})
