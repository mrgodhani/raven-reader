import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  safeStorage,
  shell,
  ShareMenu,
  type WebContents
} from 'electron'
import { join } from 'node:path'
import { BRIDGE } from '../shared/bridge/capabilities'
import type { LocaleCode } from '../shared/i18n/locales'
import type { Translate } from '../shared/i18n/translate'
import type { LibraryBackend, LibraryProblem } from '../shared/types'
import { fetchText } from './fetch'
import { readTextFile, writeTextFile } from './files'
import { registerCapability } from './bridge/register'
import { createLanguageHandlers } from './languageIpc'
import { createLibraryHandlers } from './libraryIpc'
import { createNetHandlers } from './netIpc'
import { createOpmlHandlers } from './opmlIpc'
import { createSecretStore, type SecretStore } from './secrets'
import { createSecretsHandlers } from './secretsIpc'
import { createShellHandlers } from './shellIpc'
import { createStoreHandlers } from './storeIpc'
import { createJsonStore } from './store'

/** Registers every handler the preload bridge calls. Inputs from the renderer are validated here. */
export function registerIpc(
  userDataDir: string,
  library: LibraryBackend,
  libraryProblem: LibraryProblem | null = null,
  onLanguage: (code: LocaleCode) => void = () => {},
  /** Translates in the language current at the time of each call, for the file dialogs. */
  t: Translate,
  /** The OS languages as read at startup, before anything changes the environment they come from. */
  preferred: () => readonly string[] = () => app.getPreferredSystemLanguages(),
  /** True for a syncing account, whose feeds and folders the renderer may not change. */
  isSyncedAccount: (accountId: string) => boolean = () => false
): { secrets: SecretStore } {
  const store = createJsonStore(join(userDataDir, 'raven'))
  const secrets = createSecretStore({
    file: join(userDataDir, 'raven', 'secrets.json'),
    crypto: safeStorage
  })

  registerCapability(ipcMain, BRIDGE.language, createLanguageHandlers({ preferred, onLanguage }))
  registerCapability(ipcMain, BRIDGE.store, createStoreHandlers(store))

  for (const [name, handler] of Object.entries(
    createLibraryHandlers(library, { isSyncedAccount })
  )) {
    ipcMain.handle(`library:${name}`, (_e, ...args: unknown[]) => handler(...args))
  }

  ipcMain.handle('library:problem', () => libraryProblem)

  // The `ai.` and `account.` names are refused here: an AI key is written only through
  // `ai:saveKey`, a sync account's secret only through `sync:verifyAndSave`.
  registerCapability(ipcMain, BRIDGE.secrets, createSecretsHandlers(secrets))

  // The handlers that need the calling window are built per call from the event's sender.
  const shellFor = createShellHandlers({
    openExternal: (url) => shell.openExternal(url),
    platform: () => process.platform,
    popupShare: (texts, urls, sender) => {
      const window = BrowserWindow.fromWebContents(sender as WebContents)
      new ShareMenu({ texts, urls }).popup({ window: window ?? undefined })
    }
  })
  registerCapability(ipcMain, BRIDGE.shell, shellFor)

  registerCapability(ipcMain, BRIDGE.net, createNetHandlers({ fetchText }))

  const opmlFor = createOpmlHandlers({
    windowFor: (sender) => BrowserWindow.fromWebContents(sender as WebContents),
    showOpenDialog: (window, options) =>
      window
        ? dialog.showOpenDialog(window as BrowserWindow, options)
        : dialog.showOpenDialog(options),
    showSaveDialog: (window, options) =>
      window
        ? dialog.showSaveDialog(window as BrowserWindow, options)
        : dialog.showSaveDialog(options),
    t,
    downloadsPath: () => app.getPath('downloads'),
    readTextFile,
    writeTextFile,
    showItemInFolder: (path) => shell.showItemInFolder(path)
  })
  registerCapability(ipcMain, BRIDGE.opml, opmlFor)

  // Shared with the AI wiring, which keeps its keys in the same store.
  return { secrets }
}
