import type { Translate } from '@shared/i18n/translate'
import type { LibraryProblem } from '@shared/types'
import { englishT } from './englishT'

// When saving fails (a full disk, a store over its size limit), the reader should hear about it
// once, not on every keystroke that tries to save again.
const QUIET_MS = 60_000

export function createSaveErrorReporter(
  notify: (error: Error) => void,
  now: () => number = Date.now
): (error: Error) => void {
  let last = -Infinity
  return (error) => {
    const at = now()
    if (at - last < QUIET_MS) return
    last = at
    notify(error)
  }
}

export interface SaveErrorNotice {
  title: string
  description: string
  /** Stays until dismissed: the reader is losing work and must not miss it. */
  persistent: boolean
}

/**
 * What to tell the reader. A library over the store's size limit fails every save the same way,
 * so it gets its own plain message; nothing here promises a retry will work.
 */
export function describeSaveError(error: Error, t: Translate = englishT): SaveErrorNotice {
  if (/document too large/i.test(error.message)) {
    return {
      title: t('notices.save.tooLargeTitle'),
      description: t('notices.save.tooLargeDescription'),
      persistent: true
    }
  }
  return {
    title: t('notices.save.failedTitle'),
    description: t('notices.save.failedDescription'),
    persistent: false
  }
}

/** What to tell the reader when the library file couldn't be opened the usual way. */
export function describeLibraryProblem(
  problem: LibraryProblem,
  t: Translate = englishT
): SaveErrorNotice {
  switch (problem.kind) {
    case 'corrupt':
      return {
        title: t('notices.library.corruptTitle'),
        description: t(
          problem.unsaved
            ? 'notices.library.corruptUnsavedDescription'
            : 'notices.library.corruptDescription',
          { path: problem.keptAs }
        ),
        persistent: true
      }
    case 'locked':
      return {
        title: t('notices.library.lockedTitle'),
        description: t('notices.library.lockedDescription'),
        persistent: true
      }
    case 'unavailable':
      return {
        title: t('notices.library.unavailableTitle'),
        description: t('notices.library.unavailableDescription'),
        persistent: true
      }
    case 'wrong-profile':
      return {
        title: t('notices.library.wrongProfileTitle'),
        description: t('notices.library.wrongProfileDescription'),
        persistent: true
      }
  }
}
