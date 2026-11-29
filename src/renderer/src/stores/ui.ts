import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'
import type { SourceView } from '@shared/types'
import { useSettingsStore } from './settings'

export type SettingsSection = 'feeds' | 'import' | 'sync' | 'refresh' | 'appearance' | 'proxy'
export type FullContentState = 'loading' | 'shown' | 'error'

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
  const bionic = reactive(new Set<string>())
  const fullContent = reactive<Record<string, FullContentState>>({})

  function openSettings(section?: SettingsSection): void {
    if (section) settingsSection.value = section
    view.value = 'settings'
  }

  function selectSource(next: SourceView): void {
    source.value = next
    selectedId.value = null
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
    fullContent,
    openSettings,
    selectSource,
    switchAccount,
    isBionic,
    toggleBionic
  }
})
