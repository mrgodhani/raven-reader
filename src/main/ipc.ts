import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, ShareMenu } from 'electron'
import { join } from 'node:path'
import { isSafeExternalUrl } from '../shared/url'
import type { LocaleCode } from '../shared/i18n/locales'
import type { FetchResult, LibraryBackend, LibraryProblem } from '../shared/types'
import { fetchText } from './fetch'
import { readTextFile, writeTextFile } from './files'
import { createLanguageHandlers } from './languageIpc'
import { createLibraryHandlers } from './libraryIpc'
import { createSecretStore } from './secrets'
import { createJsonStore } from './store'

const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024

/** Registers every handler the preload bridge calls. Inputs from the renderer are validated here. */
export function registerIpc(
  userDataDir: string,
  library: LibraryBackend,
  libraryProblem: LibraryProblem | null = null,
  onLanguage: (code: LocaleCode) => void = () => {}
): void {
  const store = createJsonStore(join(userDataDir, 'raven'))
  const secrets = createSecretStore({
    file: join(userDataDir, 'raven', 'secrets.json'),
    crypto: safeStorage
  })

  const language = createLanguageHandlers({
    preferred: () => app.getPreferredSystemLanguages(),
    onLanguage
  })
  ipcMain.handle('language:preferred', () => language.preferredLanguages())
  ipcMain.handle('language:set', (_e, code: unknown) => language.setLanguage(code))

  ipcMain.handle('store:read', (_e, key: unknown) => {
    if (typeof key !== 'string' || key === 'secrets') throw new Error('Invalid key')
    return store.read(key)
  })

  ipcMain.handle('store:write', (_e, key: unknown, value: unknown) => {
    if (typeof key !== 'string' || key === 'secrets') throw new Error('Invalid key')
    if (JSON.stringify(value).length > MAX_DOCUMENT_BYTES) throw new Error('Document too large')
    return store.write(key, value)
  })

  for (const [name, handler] of Object.entries(createLibraryHandlers(library))) {
    ipcMain.handle(`library:${name}`, (_e, ...args: unknown[]) => handler(...args))
  }

  ipcMain.handle('library:problem', () => libraryProblem)

  ipcMain.handle('secrets:set', (_e, name: unknown, value: unknown) => {
    if (typeof name !== 'string' || typeof value !== 'string' || value.length > 4096) {
      return { ok: false, error: 'invalid-name' }
    }
    return secrets.set(name, value)
  })
  ipcMain.handle('secrets:has', (_e, name: unknown) =>
    typeof name === 'string' ? secrets.has(name) : false
  )
  ipcMain.handle('secrets:delete', (_e, name: unknown) =>
    typeof name === 'string' ? secrets.delete(name) : undefined
  )

  ipcMain.handle('shell:open-external', async (_e, url: unknown) => {
    if (typeof url !== 'string' || !isSafeExternalUrl(url)) return false
    await shell.openExternal(url)
    return true
  })

  ipcMain.handle('net:fetch-text', (_e, url: unknown, options: unknown) => {
    if (typeof url !== 'string') {
      const refused: FetchResult = {
        ok: false,
        status: 0,
        url: '',
        contentType: '',
        body: '',
        error: { code: 'not-web-address' }
      }
      return refused
    }
    const opts = (options ?? {}) as { timeoutMs?: unknown; allowPrivate?: unknown }
    const timeoutMs =
      typeof opts.timeoutMs === 'number'
        ? Math.min(20_000, Math.max(1_000, opts.timeoutMs))
        : 15_000
    return fetchText(url, { timeoutMs, allowPrivate: opts.allowPrivate === true })
  })

  let lastSaved: string | null = null

  ipcMain.handle('opml:open', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const options: Electron.OpenDialogOptions = {
      title: 'Import OPML',
      properties: ['openFile'],
      filters: [
        { name: 'OPML', extensions: ['opml', 'xml'] },
        { name: 'All files', extensions: ['*'] }
      ]
    }
    const picked = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, error: 'canceled' }
    return readTextFile(picked.filePaths[0])
  })

  ipcMain.handle('opml:save', async (event, text: unknown, suggestedName: unknown) => {
    if (typeof text !== 'string' || text.length > 20 * 1024 * 1024) {
      return { ok: false, error: 'unwritable' }
    }
    const name =
      typeof suggestedName === 'string' && suggestedName.trim()
        ? suggestedName.replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)
        : 'Raven Reader subscriptions.opml'
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const options: Electron.SaveDialogOptions = {
      title: 'Export OPML',
      defaultPath: join(app.getPath('downloads'), name),
      filters: [{ name: 'OPML', extensions: ['opml'] }]
    }
    const target = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options)
    if (target.canceled || !target.filePath) return { ok: false, error: 'canceled' }
    const result = await writeTextFile(target.filePath, text)
    if (result.ok) lastSaved = result.path
    return result
  })

  ipcMain.handle('opml:show-saved', () => {
    if (lastSaved) shell.showItemInFolder(lastSaved)
  })

  ipcMain.handle('share', (event, payload: unknown) => {
    const { title, url } = (payload ?? {}) as { title?: unknown; url?: unknown }
    if (process.platform !== 'darwin' || typeof url !== 'string' || !isSafeExternalUrl(url))
      return 'unsupported'
    const window = BrowserWindow.fromWebContents(event.sender)
    new ShareMenu({ texts: [typeof title === 'string' ? title : ''], urls: [url] }).popup({
      window: window ?? undefined
    })
    return 'shared'
  })
}
