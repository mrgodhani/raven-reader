// Reading a File the reader picked or dropped, the way the main process reads a chosen path.
// Its own module so `bridge/web.ts` (the dev:web file input) and the settings page can both use
// it without `web.ts` importing `backend.ts`, which imports the port.
import type { OpenFileResult } from '@shared/types'

export const MAX_OPML_BYTES = 5 * 1024 * 1024

/** Reads a dropped or picked File the way the main process reads a chosen path. */
export async function readPickedFile(file: File): Promise<OpenFileResult> {
  if (file.size > MAX_OPML_BYTES) return { ok: false, error: 'too-large' }
  try {
    return { ok: true, name: file.name, text: await file.text() }
  } catch {
    return { ok: false, error: 'unreadable' }
  }
}
