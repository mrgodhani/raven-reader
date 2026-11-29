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
