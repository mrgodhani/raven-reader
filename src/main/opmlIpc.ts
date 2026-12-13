// The OPML file calls the renderer may make. Kept free of Electron imports so it can be tested in
// plain Node; ipc.ts supplies the real dialogs. It returns a factory because the dialogs attach
// to the window that made the call (the sender-factory shape of `bridge/register.ts`). The last
// saved path outlives a call, so it lives here, around that factory, not inside it.
import type { OpenDialogOptions, SaveDialogOptions } from 'electron'
import type { Translate } from '../shared/i18n/translate'
import { openOpmlOptions, saveOpmlOptions } from './dialogOptions'
import type { ReadResult, WriteResult } from './files'

const MAX_OPML_CHARS = 20 * 1024 * 1024

export interface OpmlDeps {
  /** The window that owns `sender`, or undefined when there is none. */
  windowFor(sender: unknown): unknown
  showOpenDialog(
    window: unknown,
    options: OpenDialogOptions
  ): Promise<{ canceled: boolean; filePaths: string[] }>
  showSaveDialog(
    window: unknown,
    options: SaveDialogOptions
  ): Promise<{ canceled: boolean; filePath?: string }>
  /** The language current at the time of each call. */
  t: Translate
  /** Read at call time, as `app.getPath('downloads')` is today. */
  downloadsPath(): string
  readTextFile(path: string): Promise<ReadResult>
  writeTextFile(path: string, text: string): Promise<WriteResult>
  showItemInFolder(path: string): void
}

export type OpmlOpenResult = ReadResult | { ok: false; error: 'canceled' }
export type OpmlSaveResult = WriteResult | { ok: false; error: 'canceled' }

export interface OpmlHandlers {
  open(): Promise<OpmlOpenResult>
  save(text: unknown, suggestedName: unknown): Promise<OpmlSaveResult>
  showSaved(): void
}

export function createOpmlHandlers(deps: OpmlDeps): (ctx: { sender: unknown }) => OpmlHandlers {
  let lastSaved: string | null = null

  return ({ sender }) => ({
    async open() {
      const window = deps.windowFor(sender) ?? undefined
      const picked = await deps.showOpenDialog(window, openOpmlOptions(deps.t))
      if (picked.canceled || !picked.filePaths[0]) return { ok: false, error: 'canceled' }
      return deps.readTextFile(picked.filePaths[0])
    },
    async save(text, suggestedName) {
      if (typeof text !== 'string' || text.length > MAX_OPML_CHARS) {
        return { ok: false, error: 'unwritable' }
      }
      const window = deps.windowFor(sender) ?? undefined
      const options = saveOpmlOptions(deps.t, deps.downloadsPath(), suggestedName)
      const target = await deps.showSaveDialog(window, options)
      if (target.canceled || !target.filePath) return { ok: false, error: 'canceled' }
      const result = await deps.writeTextFile(target.filePath, text)
      if (result.ok) lastSaved = result.path
      return result
    },
    showSaved() {
      if (lastSaved) deps.showItemInFolder(lastSaved)
    }
  })
}
