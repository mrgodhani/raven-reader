import { defineStore } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import type { SourceView } from '@shared/types'
import { folderNow } from '@/lib/manage'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'
import { useSyncStore } from './sync'

export type SettingsSection =
  'feeds' | 'rules' | 'import' | 'sync' | 'refresh' | 'appearance' | 'ai' | 'proxy' | 'about'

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
  const feedsFilter = ref<'all' | 'failing' | 'waiting'>('all')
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

  // A feed or folder that is open can go: unsubscribed or deleted here, or in another app. Sync, so
  // nothing is drawn for a source that isn't there.
  const library = useLibraryStore()
  watch(
    () => library.lib,
    (now, before) => {
      const shown = (lib: typeof now): Set<string> =>
        new Set(lib.feeds.filter((f) => !f.hidden).map((f) => f.id))
      const left = shown(now)
      const isGone = [...shown(before)].some((id) => !left.has(id))
      const open = source.value
      if (open.kind === 'feed' && isGone && !left.has(open.id)) {
        selectSource({ kind: 'all' })
      } else if (open.kind === 'folder' && before.folders.some((f) => f.id === open.id)) {
        const id = folderNow(before, now, open.id)
        if (id !== open.id) {
          source.value = id === null ? { kind: 'all' } : { kind: 'folder', id }
          if (catchUp.value?.kind === 'folder') closeCatchUp()
        }
      }
      if (isGone && selectedId.value !== null) void leaveLostArticle(selectedId.value)
    },
    { flush: 'sync' }
  )

  /** The open article goes with its feed. The library knows whose it is, once it has the change. */
  async function leaveLostArticle(id: string): Promise<void> {
    const article = await library.run((b) => b.get(id))
    if (article === null && selectedId.value === id) selectSource({ kind: 'all' })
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

  /** Opens Feeds & folders on an account's changes: refused ones on top, or else those waiting. */
  function showChanges(accountId: string): void {
    const { account, accounts } = useSettingsStore().state
    if (!accounts.some((a) => a.id === accountId)) return // removed since the message was shown
    if (account !== accountId) switchAccount(accountId)
    const status = useSyncStore().statusOf(accountId)
    feedsFilter.value = status && !status.refusedEdits && status.waitingEdits ? 'waiting' : 'all'
    openSettings('feeds')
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

  /** Leaves Settings for the articles a rule hides. */
  function showHidden(ruleId: string): void {
    query.value = ''
    selectSource({ kind: 'hidden', ruleId })
    view.value = 'reader'
  }

  /**
   * Opens another account: its library replaces the sidebar and list, starting from All. A rule
   * works across accounts, so the list of what it hides stays open.
   */
  function switchAccount(id: string): void {
    useSettingsStore().state.account = id
    selectSource(source.value.kind === 'hidden' ? source.value : { kind: 'all' })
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
    showChanges,
    openCatchUp,
    openArticle,
    backToCatchUp,
    selectSource,
    showHidden,
    switchAccount,
    isBionic,
    toggleBionic
  }
})
