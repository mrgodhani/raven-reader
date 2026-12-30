import { computed, type ComputedRef } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import type { MessageKey } from '@shared/i18n/translate'
import type { SourceView } from '@shared/types'
import { useI18n } from '@/composables/useI18n'
import { platform } from '@/lib/backend'
import { useLibraryStore } from '@/stores/library'
import { conditionsText } from '@/lib/ruleText'
import { useRulesStore } from '@/stores/rules'
import { useSettingsStore } from '@/stores/settings'

export const isMac = (): boolean => platform() === 'darwin'
export const isWindows = (): boolean => platform() === 'win32'

export function useIsDark(): ComputedRef<boolean> {
  const settings = useSettingsStore()
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)')
  return computed(
    () =>
      settings.state.theme === 'dark' || (settings.state.theme === 'system' && prefersDark.value)
  )
}

const VIEW_TITLES: Record<'all' | 'today' | 'favourites', MessageKey> = {
  all: 'shell.sidebar.allArticles',
  today: 'shell.sidebar.today',
  favourites: 'shell.sidebar.favourites'
}

/** Human title for whatever the article list is showing, in the interface language. */
export function useSourceTitle(source: () => SourceView): ComputedRef<string> {
  const library = useLibraryStore()
  const rules = useRulesStore()
  const { t, format } = useI18n()
  return computed(() => {
    const view = source()
    // A folder's or feed's own name is the reader's data and is shown as it is.
    if (view.kind === 'folder') {
      return library.folders.find((f) => f.id === view.id)?.name ?? t('list.fallbackFolder')
    }
    if (view.kind === 'feed') {
      return library.feedsById.get(view.id)?.title ?? t('list.fallbackFeed')
    }
    if (view.kind === 'hidden') {
      const rule = rules.byId.get(view.ruleId)?.rule
      if (!rule) return t('list.hidden.noneTitle')
      return rule.name
        ? t('list.hidden.by', { rule: rule.name })
        : t('list.hidden.when', { conditions: conditionsText(rule, t, format.value.list) })
    }
    return t(VIEW_TITLES[view.kind])
  })
}
