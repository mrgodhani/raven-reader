// What the OPML file dialogs and the startup error box say, built from a translator. Pure, so it is
// tested in plain Node; ipc.ts and index.ts hand the result to Electron's `dialog`.
import { join } from 'node:path'
import type { MessageBoxOptions, OpenDialogOptions, SaveDialogOptions } from 'electron'
import type { Translate } from '../shared/i18n/translate'

// OPML is the format's name, the same in every language.
const OPML = 'OPML'

export function openOpmlOptions(t: Translate): OpenDialogOptions {
  return {
    title: t('files.importTitle'),
    properties: ['openFile'],
    filters: [
      { name: OPML, extensions: ['opml', 'xml'] },
      { name: t('files.allFiles'), extensions: ['*'] }
    ]
  }
}

// A file name from the renderer, made safe: no path separators or characters Windows refuses, no
// bidi isolation characters (a translated name can carry them around its date), at most 120 long.
const UNSAFE = /[\\/:*?"<>|]/g
const BIDI_CONTROLS = /\p{Bidi_Control}/gu

function safeFileName(name: string): string {
  return name.replace(BIDI_CONTROLS, '').replace(UNSAFE, '-').slice(0, 120)
}

/**
 * The export dialog. With no usable name suggested, the file is named from the catalog in the
 * language current at the time of the call.
 */
export function saveOpmlOptions(
  t: Translate,
  downloadsDir: string,
  suggestedName: unknown,
  today: string = new Date().toISOString().slice(0, 10)
): SaveDialogOptions {
  const suggested = typeof suggestedName === 'string' ? safeFileName(suggestedName).trim() : ''
  const name = suggested || safeFileName(t('files.exportName', { date: today }))
  return {
    title: t('files.exportTitle'),
    defaultPath: join(downloadsDir, name),
    filters: [{ name: OPML, extensions: ['opml'] }]
  }
}

/** The error box shown when not even an empty library can start, in the startup language. */
export function startupErrorMessage(t: Translate): { title: string; content: string } {
  return { title: t('startup.errorTitle'), content: t('startup.errorBody') }
}

/** The one-time offer to move the app into Applications (macOS). Move is the default button. */
export function moveToApplicationsOptions(t: Translate): MessageBoxOptions {
  return {
    type: 'question',
    message: t('moveToApplications.title'),
    detail: t('moveToApplications.message'),
    buttons: [t('moveToApplications.move'), t('moveToApplications.keep')],
    defaultId: 0,
    cancelId: 1
  }
}

/** Asked when Applications already holds a copy; replacing a reader's app is never the default. */
export function replaceCopyOptions(t: Translate): MessageBoxOptions {
  return {
    type: 'warning',
    message: t('moveToApplications.conflictTitle'),
    detail: t('moveToApplications.conflictMessage'),
    buttons: [t('moveToApplications.replace'), t('moveToApplications.keep')],
    defaultId: 1,
    cancelId: 1
  }
}
