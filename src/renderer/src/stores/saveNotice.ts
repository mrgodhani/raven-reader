import { toast } from 'vue-sonner'
import type { LibraryProblem } from '@shared/types'
import { useI18n } from '@/composables/useI18n'
import {
  createSaveErrorReporter,
  describeLibraryProblem,
  describeSaveError
} from '@/lib/saveErrors'

/** Shared by every persisted store, so one failing disk produces one notice, not several. */
export const reportSaveError = createSaveErrorReporter((error) => {
  console.error(error)
  const notice = describeSaveError(error, useI18n().t)
  // One id, so a repeat replaces the notice on screen rather than stacking a second one.
  toast.error(notice.title, {
    id: 'save-error',
    description: notice.description,
    duration: notice.persistent ? Infinity : undefined
  })
})

/** Shown when a page of articles couldn't be read. One id, so repeats replace the notice. */
export function reportLoadError(error: unknown): void {
  console.error(error)
  const { t } = useI18n()
  toast.error(t('notices.articles.loadFailedTitle'), {
    id: 'load-error',
    description: t('notices.articles.loadFailedDescription')
  })
}

/** Shown at startup when the library had to be recovered or couldn't be opened. */
export function reportLibraryProblem(problem: LibraryProblem): void {
  const notice = describeLibraryProblem(problem, useI18n().t)
  toast.error(notice.title, {
    id: 'library-problem',
    description: notice.description,
    duration: Infinity
  })
}

/**
 * Asks the main process whether the library opened normally and tells the reader if not. Call it
 * after the app has mounted: the toaster only shows notices raised once it is on screen.
 */
export async function announceLibraryProblem(
  read: () => Promise<LibraryProblem | null>
): Promise<void> {
  const problem = await read()
  if (problem) reportLibraryProblem(problem)
}
