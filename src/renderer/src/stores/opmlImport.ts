import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef } from 'vue'
import { toast } from 'vue-sonner'
import type { CodedError } from '@shared/errors'
import { fetchText } from '@/lib/backend'
import { checkFeeds, type CheckProgress, type FeedCheck } from '@/lib/importRunner'
import { LOCAL_ACCOUNT, scopeLibrary } from '@/lib/accounts'
import { parseOpml, planImport, type ImportPlan } from '@/lib/opml'
import { useLibraryStore } from './library'
import { useUiStore } from './ui'

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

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
  const phase = ref<'idle' | 'preview' | 'importing' | 'done'>('idle')
  const fileName = ref('')
  const error = ref<string | null>(null)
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
      error.value =
        parsed.error === 'empty'
          ? `No feeds found in ${name}.`
          : `${name} isn’t an OPML file. Export your subscriptions as OPML from your other reader and try again.`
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

  function fail(message: string): void {
    reset()
    error.value = message
  }

  const watching = (): boolean => ui.view === 'settings' && ui.settingsSection === 'import'

  function tellWhenOutOfSight(result: ImportSummary): void {
    if (watching()) return
    const failed = result.failures.length
    const headline = `Imported ${plural(result.added, 'feed', 'feeds')}`
    if (!failed) {
      toast.success(headline)
      return
    }
    toast(headline, {
      description: `${failed} can’t be reached`,
      action: {
        label: 'Show failing feeds',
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
    announcement.value = `Importing ${plural(added.length, 'feed', 'feeds')}.`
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
      await checkFeeds(added, fetchText, {
        onResult: record,
        onProgress: (p) => {
          progress.value = p
          if (!halfway && p.total > 3 && p.done * 2 >= p.total && p.done < p.total) {
            halfway = true
            announcement.value = `Checked ${p.done} of ${p.total} feeds.`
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
        ? 'Import stopped.'
        : failures.length
          ? `Import finished. ${failures.length} can’t be reached.`
          : 'Import finished.'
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
