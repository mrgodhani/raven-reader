import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef } from 'vue'
import { toast } from 'vue-sonner'
import type { CodedError } from '@shared/errors'
import type { Message } from '@shared/i18n/translate'
import { useI18n } from '@/composables/useI18n'
import { bridge } from '@/lib/bridge/port'
import { checkFeeds, type CheckProgress, type FeedCheck } from '@/lib/importRunner'
import { LOCAL_ACCOUNT, scopeLibrary } from '@/lib/accounts'
import { parseOpml, planImport, type ImportPlan } from '@/lib/opml'
import { useLibraryStore } from './library'
import { useUiStore } from './ui'

export interface ImportSummary {
  added: number
  articles: number
  cancelled: boolean
  failures: { feedId: string; title: string; error: CodedError }[]
}

/**
 * The OPML import, from preview to summary. It lives in a store rather than the Settings page,
 * so an import keeps running when the reader goes back to reading.
 */
export const useOpmlImportStore = defineStore('opmlImport', () => {
  const library = useLibraryStore()
  const ui = useUiStore()
  const { t } = useI18n()
  const phase = ref<'idle' | 'preview' | 'importing' | 'done'>('idle')
  const fileName = ref('')
  /** Why a file couldn’t be loaded, as a message so the page shows it in the current language. */
  const error = ref<Message | null>(null)
  const plan = shallowRef<ImportPlan | null>(null)
  const chosen = reactive(new Set<string>())
  const progress = ref<CheckProgress>({ done: 0, total: 0, failed: 0 })
  const summary = ref<ImportSummary | null>(null)
  /** Milestones for a polite live region, so a screen reader hears how the import is going. */
  const announcement = ref('')
  let cancelled = false

  const chosenCount = computed(
    () =>
      plan.value?.groups.flatMap((g) => g.entries).filter((e) => !e.following && chosen.has(e.url))
        .length ?? 0
  )

  function reset(): void {
    phase.value = 'idle'
    fileName.value = ''
    error.value = null
    plan.value = null
    chosen.clear()
    summary.value = null
  }

  function load(name: string, text: string): void {
    reset()
    const parsed = parseOpml(text)
    if (!parsed.ok) {
      error.value = {
        key:
          parsed.error === 'empty'
            ? 'settings.import.errors.empty'
            : 'settings.import.errors.notOpml',
        params: { name }
      }
      return
    }
    fileName.value = name
    // Imports go to Local, so "already following" means followed in Local.
    plan.value = planImport(scopeLibrary(library.lib, LOCAL_ACCOUNT), parsed)
    // Feeds on the reader's own network are offered, never assumed.
    for (const entry of plan.value.groups.flatMap((g) => g.entries)) {
      if (!entry.following && !entry.localNetwork) chosen.add(entry.url)
    }
    phase.value = 'preview'
  }

  function fail(message: Message): void {
    reset()
    error.value = message
  }

  const watching = (): boolean => ui.view === 'settings' && ui.settingsSection === 'import'

  function tellWhenOutOfSight(result: ImportSummary): void {
    if (watching()) return
    const failed = result.failures.length
    const headline = t('settings.import.toastImported', {
      feeds: t('dialogs.addFeed.feedCount', { count: result.added })
    })
    if (!failed) {
      toast.success(headline)
      return
    }
    toast(headline, {
      description: t('settings.import.toastFailed', { count: failed }),
      action: {
        label: t('settings.import.showFailing'),
        onClick: () => {
          ui.feedsFilter = 'failing'
          ui.openSettings('feeds')
        }
      }
    })
  }

  async function start(): Promise<void> {
    if (!plan.value || phase.value !== 'preview') return
    const added = library.importPlan(plan.value, new Set(chosen))
    cancelled = false
    phase.value = 'importing'
    progress.value = { done: 0, total: added.length, failed: 0 }
    announcement.value = t('settings.import.announceStart', { count: added.length })
    let articles = 0
    const failures: ImportSummary['failures'] = []
    const titleOf = (feedId: string, url: string): string =>
      library.feedsById.get(feedId)?.title ?? url
    // Each result is saved as it lands, so leaving or quitting mid-import keeps what was checked.
    const recordOne = async (result: FeedCheck): Promise<void> => {
      try {
        articles += await library.recordCheck(result)
        if (!result.ok) {
          failures.push({
            feedId: result.feedId,
            title: titleOf(result.feedId, result.url),
            error: result.error
          })
        }
      } catch (error) {
        console.error(error)
        failures.push({
          feedId: result.feedId,
          title: titleOf(result.feedId, result.url),
          error: { code: 'save-failed' }
        })
      }
    }
    const recording: Promise<void>[] = []
    const record = (result: FeedCheck): void => {
      recording.push(recordOne(result))
    }
    let halfway = false
    try {
      await checkFeeds(added, (url, options) => bridge().net.fetchText(url, options), {
        onResult: record,
        onProgress: (p) => {
          progress.value = p
          if (!halfway && p.total > 3 && p.done * 2 >= p.total && p.done < p.total) {
            halfway = true
            announcement.value = t('settings.import.announceHalf', { done: p.done, total: p.total })
          }
        },
        isCancelled: () => cancelled
      })
    } catch (error) {
      console.error(error)
    } finally {
      // Even after a failure, wait for the checks already running to be saved before summing up.
      await Promise.all(recording)
      const result = { added: added.length, articles, cancelled, failures }
      summary.value = result
      phase.value = 'done'
      announcement.value = cancelled
        ? t('settings.import.announceStopped')
        : failures.length
          ? t('settings.import.announceFailed', { count: failures.length })
          : t('settings.import.announceDone')
      tellWhenOutOfSight(result)
    }
  }

  function cancel(): void {
    cancelled = true
  }

  return {
    phase,
    fileName,
    error,
    plan,
    chosen,
    chosenCount,
    progress,
    summary,
    announcement,
    load,
    fail,
    start,
    cancel,
    reset
  }
})
