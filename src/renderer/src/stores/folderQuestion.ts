import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

/** A move that takes feeds out of folders Raven doesn't show, which the reader has to agree to. */
export interface FolderQuestion {
  /** The feed's name, when it is about one feed. */
  name?: string
  count: number
  /** The folders they are taken out of. */
  folders: string[]
  /** Where they go. */
  to: string
  service: string
}

/**
 * Asks once for a whole move, wherever it was made. App shows the dialog while `open` is set, and
 * the change waits for the answer.
 */
export const useFolderQuestionStore = defineStore('folderQuestion', () => {
  const open = shallowRef<FolderQuestion | null>(null)
  let settle: ((agreed: boolean) => void) | null = null

  function answer(agreed: boolean): void {
    settle?.(agreed)
    settle = null
    open.value = null
  }

  function ask(question: FolderQuestion): Promise<boolean> {
    answer(false) // an earlier question still open is dropped with its change
    open.value = question
    return new Promise((resolve) => (settle = resolve))
  }

  return { open, ask, answer }
})
