import type { LibraryProblem } from '@shared/types'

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
export function describeSaveError(error: Error): SaveErrorNotice {
  if (/document too large/i.test(error.message)) {
    return {
      title: 'Your library is too large to save',
      description:
        'Changes you make now won’t be kept after you quit. Remove feeds you no longer read to make room.',
      persistent: true
    }
  }
  return {
    title: 'Couldn’t save your changes',
    description: 'Recent changes may not be kept after you quit.',
    persistent: false
  }
}

/** What to tell the reader when the library file couldn't be opened the usual way. */
export function describeLibraryProblem(problem: LibraryProblem): SaveErrorNotice {
  switch (problem.kind) {
    case 'corrupt':
      return {
        title: 'Your library file was damaged',
        description: problem.unsaved
          ? `Raven Reader kept the damaged file at ${problem.keptAs}, but couldn’t start a new library file. You’re seeing an empty library, and changes you make now won’t be kept after you quit.`
          : `Raven Reader kept the damaged file at ${problem.keptAs} and started a new, empty library.`,
        persistent: true
      }
    case 'locked':
      return {
        title: 'Your library is in use',
        description:
          'Another copy of Raven Reader may have it open. You’re seeing an empty library, and changes you make now won’t be kept after you quit.',
        persistent: true
      }
    case 'unavailable':
      return {
        title: 'Couldn’t open your library',
        description:
          'Raven Reader can’t read or write its library file, so you’re seeing an empty library and changes you make now won’t be kept after you quit. Check that its folder is writable.',
        persistent: true
      }
    case 'wrong-profile':
      return {
        title: 'This library file belongs to another profile',
        description:
          'You’re seeing an empty library, and changes you make now won’t be kept after you quit.',
        persistent: true
      }
  }
}
