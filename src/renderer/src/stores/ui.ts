import { defineStore } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import type { SourceView } from '@shared/types'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'

export type SettingsSection =
  'feeds' | 'import' | 'sync' | 'refresh' | 'appearance' | 'ai' | 'proxy' | 'about'

/** Session-only interface state: what is open, selected and toggled right now. */
export const useUiStore = defineStore('ui', () => {
  const view = ref<'reader' | 'settings'>('reader')
  const settingsSection = ref<SettingsSection>('feeds')
  const source = ref<SourceView>({ kind: 'all' })
  const selectedId = ref<string | null>(null)
  const query = ref('')
  const addFeedOpen = ref(false)
  const displayMenuOpen = ref(false)
  const addFeedPrefill = ref('')
  /** A filter the Feeds & folders table applies when it next opens. */
  const feedsFilter = ref<'all' | 'failing'>('all')
  /** Settings › Accounts opens straight to the add form when this is set. */
  const addAccountRequested = ref(false)
  /** The source whose Catch-up briefing is open in place of the article list, or null. */
  const catchUp = ref<SourceView | null>(null)
  /**
   * Which briefing that is (its digest key), fixed when it was opened. Never recomputed from the
   * clock, so a Today briefing left open past midnight stays the one on screen.
   */
  const catchUpKey = ref<string | null>(null)
  /** The open article came from the briefing, so Back returns to it. */
  const returnToCatchUp = ref(false)
  const catchUpScroll = ref(0)
  const bionic = reactive(new Set<string>())
  /**
   * Focus hides the sidebar and the article list so the article fills the window. Session-only:
   * it is never saved and is not part of `Settings`.
   */
  const focus = ref(false)
  /** Focus needs an article open in the reader. */
  const canFocus = computed(() => view.value === 'reader' && selectedId.value !== null)

  // The one exit rule: whatever takes the article away (Back to catch-up, a new source, Settings, a
  // direct write) turns Focus off at once. Sync, so no render ever sees Focus without an article,
  // and the flag itself is cleared, so it does not come back with the next article.
  watch(
    canFocus,
    (ok) => {
      if (!ok) focus.value = false
    },
    { flush: 'sync' }
  )

  /** Turns Focus on or off; it refuses to turn on when there is no article to focus on. */
  function toggleFocus(): void {
    focus.value = !focus.value && canFocus.value
  }

  function closeCatchUp(): void {
    catchUp.value = null
    catchUpKey.value = null
    returnToCatchUp.value = false
  }

  function openSettings(section?: SettingsSection): void {
    if (section) settingsSection.value = section
    view.value = 'settings'
    closeCatchUp()
  }

  /** Shows the briefing `key` for `next` in the reading pane; `aiDigest.show` decides the key. */
  function openCatchUp(next: SourceView, key: string): void {
    view.value = 'reader'
    selectedId.value = null
    catchUp.value = next
    catchUpKey.value = key
    returnToCatchUp.value = false
    catchUpScroll.value = 0
  }

  /** Opens an article and marks it read; one opened from the briefing keeps the briefing to return to. */
  function openArticle(id: string, opts?: { fromCatchUp?: boolean }): void {
    selectedId.value = id
    useLibraryStore().setRead(id, true)
    if (opts?.fromCatchUp) returnToCatchUp.value = true
    else closeCatchUp()
  }

  function backToCatchUp(): void {
    selectedId.value = null
    returnToCatchUp.value = false
  }

  function selectSource(next: SourceView): void {
    source.value = next
    selectedId.value = null
    closeCatchUp()
  }

  /** Opens another account: its library replaces the sidebar and list, starting from All. */
  function switchAccount(id: string): void {
    useSettingsStore().state.account = id
    selectSource({ kind: 'all' })
    query.value = ''
  }

  function isBionic(id: string): boolean {
    return bionic.has(id)
  }

  function toggleBionic(id: string): void {
    if (bionic.has(id)) bionic.delete(id)
    else bionic.add(id)
  }

  return {
    view,
    settingsSection,
    source,
    selectedId,
    query,
    addFeedOpen,
    displayMenuOpen,
    addFeedPrefill,
    feedsFilter,
    addAccountRequested,
    catchUp,
    catchUpKey,
    returnToCatchUp,
    catchUpScroll,
    focus,
    canFocus,
    toggleFocus,
    openSettings,
    openCatchUp,
    openArticle,
    backToCatchUp,
    selectSource,
    switchAccount,
    isBionic,
    toggleBionic
  }
})
