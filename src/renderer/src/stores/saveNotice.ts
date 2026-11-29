import { toast } from 'vue-sonner'
import { createSaveErrorReporter, describeSaveError } from '@/lib/saveErrors'

/** Shared by every persisted store, so one failing disk produces one notice, not several. */
export const reportSaveError = createSaveErrorReporter((error) => {
  console.error(error)
  const notice = describeSaveError(error)
  // One id, so a repeat replaces the notice on screen rather than stacking a second one.
  toast.error(notice.title, {
    id: 'save-error',
    description: notice.description,
    duration: notice.persistent ? Infinity : undefined
  })
})
