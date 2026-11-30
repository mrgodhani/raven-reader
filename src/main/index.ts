import { app, BrowserWindow, dialog, Menu, nativeTheme, session, shell } from 'electron'
import { join } from 'node:path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { isSafeExternalUrl } from '../shared/url'
import { closeDb } from './db'
import { chooseProfile } from './db/profile'
import { openProfileSafely } from './db/recovery'
import { createLibraryRepository } from './db/repository'
import { readSavedLanguage, resolveStartupLocale, translatorFor } from './i18n'
import { registerIpc } from './ipc'
import { createMenuController } from './menu'

function createWindow(): void {
  const mac = process.platform === 'darwin'
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 580,
    show: false,
    title: 'Raven Reader',
    // Match the theme so the window never flashes white in dark mode.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#08090a' : '#ffffff',
    ...(mac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 18 } }
      : { icon }),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  window.on('ready-to-show', () => window.show())

  // Links never open inside the app: web links go to the system browser, everything else is refused.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl && url.startsWith(devUrl)) return
    event.preventDefault()
    if (isSafeExternalUrl(url) || url.startsWith('mailto:')) void shell.openExternal(url)
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    window.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('app.ravenreader')

  // YouTube's privacy-enhanced player refuses embeds without a referrer; file:// pages send none.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://www.youtube-nocookie.com/*'] },
    (details, callback) => {
      details.requestHeaders['Referer'] = 'https://ravenreader.app/'
      callback({ requestHeaders: details.requestHeaders })
    }
  )

  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
  const userData = app.getPath('userData')

  // The language is read before the menu and the window exist, so neither flashes English. The
  // renderer later reports the language it resolved; the menu rebuilds only if that differs.
  const startLocale = resolveStartupLocale(
    readSavedLanguage(userData),
    app.getPreferredSystemLanguages()
  )
  const menu = createMenuController({
    platform: process.platform,
    dev: is.dev,
    translatorFor,
    install: (template) => Menu.setApplicationMenu(Menu.buildFromTemplate(template)),
    initial: startLocale
  })
  menu.install()
  const profile = chooseProfile({ dev: is.dev, env: process.env })
  let opened: ReturnType<typeof openProfileSafely>
  try {
    opened = openProfileSafely(join(userData, 'raven'), profile, {
      migrationsFolder: join(app.getAppPath(), 'drizzle')
    })
  } catch (error) {
    // Not even an empty library can start (a broken install, say). Say so, rather than showing nothing.
    console.error(error)
    dialog.showErrorBox(
      'Raven Reader can’t start',
      'Its library couldn’t be set up. Reinstalling the app may fix this.'
    )
    app.exit(1)
    return
  }
  const { db, problem } = opened
  app.on('will-quit', () => closeDb(db))
  registerIpc(userData, createLibraryRepository(db), problem, (code) => {
    menu.setLanguage(code)
  })
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
