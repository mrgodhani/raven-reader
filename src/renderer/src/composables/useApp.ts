import { computed, type ComputedRef } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import type { SourceView } from '@shared/types'
import { platform } from '@/lib/backend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'

export const isMac = (): boolean => platform() === 'darwin'

export function useIsDark(): ComputedRef<boolean> {
  const settings = useSettingsStore()
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)')
  return computed(
    () =>
      settings.state.theme === 'dark' || (settings.state.theme === 'system' && prefersDark.value)
  )
}

/** Human title for whatever the article list is showing. */
export function useSourceTitle(source: () => SourceView): ComputedRef<string> {
  const library = useLibraryStore()
  return computed(() => {
    const view = source()
    if (view.kind === 'folder') {
      return library.folders.find((f) => f.id === view.id)?.name ?? 'Folder'
    }
    if (view.kind === 'feed') return library.feedsById.get(view.id)?.title ?? 'Feed'
    return { all: 'All articles', today: 'Today', favourites: 'Favourites' }[view.kind]
  })
}
