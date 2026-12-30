import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  powerMonitor,
  protocol,
  ipcMain,
  safeStorage,
  screen,
  session,
  shell,
  Tray
} from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import trayIco from '../../resources/icon.ico?asset'
import type { ProxyPrefs } from '../shared/types'
import { isSafeExternalUrl } from '../shared/url'
import { APP_ORIGIN, APP_SCHEME, appPageUrl, originOf } from './appUrl'
import { createAppProtocolHandler } from './appProtocol'
import { frameNavigationAllowed, redirectAllowed, topNavigation } from './navigation'
import { allowPermission, denyAll, EMBED_ORIGINS } from './permissions'
import { closeDb } from './db'
import { latestDigest, saveDigest, unreadForDigest } from './db/digest'
import { articleForSummary, saveSummary, summaryFor } from './db/summary'
import { chooseProfile } from './db/profile'
import { openProfileSafely } from './db/recovery'
import { createLibraryRepository } from './db/repository'
import { moveToApplicationsOptions, replaceCopyOptions, startupErrorMessage } from './dialogOptions'
import { offerMoveToApplications } from './moveToApplications'
import { claimSingleInstance } from './singleInstance'
import {
  chromeOptions,
  initialWindowWidth,
  MIN_WINDOW_HEIGHT,
  minWindowWidth
} from './windowChrome'
import { createWindowHandlers } from './windowIpc'
import {
  applyChromiumLanguage,
  createMainLanguage,
  readPreferredLanguages,
  resolveStartupLocale,
  translatorFor
} from './i18n'
import { adapters } from './ai/adapters'
import { createDigestKind } from './ai/digestKind'
import { createSummaryKind } from './ai/summaryKind'
import { aiPrefsListener, createAiHandlers } from './ai/ipc'
import { createAiJobs } from './ai/jobs'
import { keychainUsable } from './ai/keychain'
import { createLocalTransport } from './ai/localTransport'
import { createAiService } from './ai/service'
import { aiTarget } from './ai/target'
import { createNarration, narrationPrefsListener } from './ai/narrationWiring'
import { createTransport } from './ai/transport'
import { fetchText } from './fetch'
import { BRIDGE } from '../shared/bridge/capabilities'
import { broadcaster } from './bridge/broadcast'
import { registerCapability } from './bridge/register'
import { guardIpc, isTrustedSender, senderInfoOf } from './bridge/trust'
import { createProxyHandlers } from './proxy/ipc'
import { createProxyRouter, useProxyRouter } from './proxy/router'
import { applyProxyToSessions, proxyBlocked, proxyCredentialsFor } from './proxy/session'
import { registerIpc } from './ipc'
import {
  trayAvailableFor,
  trayImageSpec,
  quitWhenLastWindowCloses,
  shouldKeepRunning
} from '../shared/refreshPolicy'
import { createRefreshHandlers } from './refresh/ipc'
import { createParserSession } from './refresh/parser'
import { createRefreshService } from '../shared/refreshService'
import { createTrayController } from './refresh/tray'
import { openWorkerTransport, WORKER_PARTITION } from './refresh/workerWindow'
import { createJsonStore } from './store'
import {
  accountSecretScope,
  loadSecretBinding,
  proxySecretScope,
  secretScopesStore,
  usableAccountSecret,
  usableProxyPassword,
  usableProxyPasswordFor
} from './secretBinding'
import { updateModeFor, type InstallKind } from '../shared/update'
import { detectInstallKind } from './update/installKind'
import { createUpdateHandlers } from './update/ipc'
import { createLatestVersion } from './update/latestVersion'
import { createUpdateService } from './update/service'
import { UPDATER_SESSION, createElectronUpdater, electronAutoUpdater } from './update/updater'
import { createMenuController } from './menu'
import { isSyncable, SERVICES } from '../shared/sync/services'
import { createStartupTrace } from './startupTrace'
import { createSettingsMirror } from './settings/mirror'
import { readSavedSettings } from './settings/snapshot'
import { createSyncHandlers } from './sync/ipc'
import { createEditManager } from './sync/manage'
import { PROTOCOLS } from './sync/protocols'
import {
  createSyncService,
  defaultTransportFor,
  type SyncService as SyncEngineService
} from './sync/service'

/**
 * Stands in for the sync service when the library couldn't be opened normally: nothing is saved
 * this session, so nothing is synced, and a new account can't be checked (a service without an
 * adapter only stores its secret, which still works).
 */
function inertSyncService(): SyncEngineService {
  return {
    setAccounts: () => {},
    syncAll: async () => {},
    syncNow: async () => {},
    onQueued: () => {},
    onEdited: async () => new Map(),
    cameOnline: () => {},
    status: () => [],
    verify: async () => ({ ok: false, error: { code: 'save-failed' } }),
    signedIn: () => {},
    stop: () => {}
  }
}

/**
 * Gives a window the minimum width its display has room for: 1240 px, or a narrower display's
 * work area. Read from the display the window is on now, so it follows a move or a scale change.
 */
function fitMinimumSize(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  const { width } = screen.getDisplayMatching(window.getBounds()).workAreaSize
  window.setMinimumSize(minWindowWidth(width), MIN_WINDOW_HEIGHT)
}

function createWindow(onClosed: () => void = () => {}): BrowserWindow {
  // The window doesn't exist yet, so it is sized for the primary display, where it opens; the
  // minimum is checked again below against the display it actually landed on.
  const { width: workAreaWidth } = screen.getPrimaryDisplay().workAreaSize
  const window = new BrowserWindow({
    width: initialWindowWidth(workAreaWidth),
    height: 860,
    minWidth: minWindowWidth(workAreaWidth),
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    title: 'Raven Reader',
    // Match the theme so the window never flashes white in dark mode.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#08090a' : '#ffffff',
    ...chromeOptions(process.platform, icon, nativeTheme.shouldUseDarkColors),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  fitMinimumSize(window)

  window.on('ready-to-show', () => {
    trace.mark('window ready-to-show')
    window.show()
  })
  window.webContents.on('did-finish-load', () => trace.mark('renderer did-finish-load'))
  window.webContents.on('console-message', (event) => {
    if (event.message === '[raven] mounted') trace.mark('renderer mounted')
  })
  window.on('closed', onClosed)

  // Links never open inside the app: web links go to the system browser, everything else is refused.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // The window shows the app's own page and nothing else (navigation.ts).
  window.webContents.on('will-navigate', (event, url) => {
    const where = topNavigation(url, PAGE_ORIGIN)
    if (where === 'stay') return
    event.preventDefault()
    if (where === 'open-externally') void shell.openExternal(url)
  })
  // will-navigate is the top frame's; an embedded player may only move within its own origin.
  window.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !frameNavigationAllowed(event.url, EMBED_ORIGINS)) {
      event.preventDefault()
    }
  })
  window.webContents.on('will-redirect', (event) => {
    if (event.isMainFrame && !redirectAllowed(event.url, PAGE_ORIGIN)) event.preventDefault()
  })

  window.loadURL(DEV_RENDERER_URL ?? appPageUrl('index.html'))
  return window
}

// The app's pages are served from app://raven (appProtocol.ts) rather than file://, so they have an
// origin of their own. Registered before the app is ready, as Electron requires. `corsEnabled`
// because the built page loads its modules with `crossorigin`; `codeCache` keeps V8's compiled
// code between launches, as file:// pages had it.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      codeCache: true
    }
  }
])
// In development the pages come from the electron-vite dev server instead.
const DEV_RENDERER_URL = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
/** The origin of the app's own pages: the bridge answers it and the permission policy trusts it. */
const PAGE_ORIGIN = (DEV_RENDERER_URL && originOf(DEV_RENDERER_URL)) || APP_ORIGIN

// The language is settled before the app is ready, so Chromium's own text can follow it and the
// menu and first window never flash English. The OS languages are read once, here, because on
// Linux applying the language below changes what the OS call reports afterwards.
const userData = app.getPath('userData')
// `RAVEN_STARTUP_TRACE=1` prints how long each stage before the first window takes.
const trace = createStartupTrace({
  enabled: process.env['RAVEN_STARTUP_TRACE'] === '1',
  now: () => performance.now(),
  log: (line) => console.log(line)
})
const preferredLanguages = readPreferredLanguages(() => app.getPreferredSystemLanguages())
// The one read of settings.json: the language here, and the settings main mirrors below.
const { language: savedLanguage, ...savedSlices } = readSavedSettings(userData)
const startLocale = resolveStartupLocale(savedLanguage, preferredLanguages)
if (process.platform === 'linux') applyChromiumLanguage(startLocale, app.commandLine, process.env)

app.whenReady().then(async () => {
  trace.mark('app ready')
  // The MSIX package supplies the AppUserModelID; overriding it breaks taskbar and notification identity.
  if (!process.windowsStore) electronApp.setAppUserModelId('app.ravenreader')
  // Main's copy of the mirrored settings, from the saved values; the renderer's pushes change it.
  const mirror = createSettingsMirror(savedSlices)

  // First, before the library, the timers or a window exist, so a relaunch from Applications cuts
  // nothing short. macOS only; the dialogs follow the startup language.
  const moveStore = createJsonStore(join(userData, 'raven'))
  const startT = translatorFor(startLocale)
  const moved = await offerMoveToApplications({
    platform: process.platform,
    packaged: app.isPackaged,
    inApplications: () => app.isInApplicationsFolder(),
    declined: async () => moveStore.read('move-to-applications').then((v) => v !== undefined),
    remember: () => moveStore.write('move-to-applications', { declined: true }),
    ask: async () => {
      const { response } = await dialog.showMessageBox(moveToApplicationsOptions(startT))
      return response === 0 ? 'move' : 'keep'
    },
    confirmReplace: () => dialog.showMessageBoxSync(replaceCopyOptions(startT)) === 0,
    move: (conflictHandler) => app.moveToApplicationsFolder({ conflictHandler }),
    log: (error) => console.warn('Move to Applications', error)
  })
  if (moved === 'relaunching') return
  trace.mark('move-to-applications check')

  // After the move check, whose relaunch starts a new copy while this one is still alive. A second
  // launch quits here; the running copy shows its window (or opens one, from the tray).
  const profile = chooseProfile({ dev: is.dev, env: process.env })
  let revealWindow = (): void => {}
  const goesOn = claimSingleInstance(
    {
      profile,
      requestLock: () => app.requestSingleInstanceLock(),
      onSecondInstance: (listener) => app.on('second-instance', listener),
      quit: () => app.quit()
    },
    () => revealWindow()
  )
  if (!goesOn) return

  // The app's pages, for the reader's window and the hidden refresh worker's own session.
  if (!DEV_RENDERER_URL) {
    const serveApp = createAppProtocolHandler({
      root: join(__dirname, '../renderer'),
      readFile: (path) => readFile(path),
      log: (message, error) => console.warn(message, error)
    })
    protocol.handle(APP_SCHEME, serveApp)
    session.fromPartition(WORKER_PARTITION).protocol.handle(APP_SCHEME, serveApp)
  }
  // Permissions are refused unless permissions.ts allows them: Electron grants every request when
  // no handler is set. The worker and the updater's sessions load no page that needs one.
  const permissionPolicy = { appOrigin: PAGE_ORIGIN, embedOrigins: EMBED_ORIGINS }
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(allowPermission(permissionPolicy, permission, details.requestingUrl))
  )
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    allowPermission(permissionPolicy, permission, requestingOrigin)
  )
  for (const closed of [
    session.fromPartition(WORKER_PARTITION),
    session.fromPartition(UPDATER_SESSION, { cache: false })
  ]) {
    closed.setPermissionRequestHandler((_contents, _permission, callback) => callback(denyAll()))
    closed.setPermissionCheckHandler(denyAll)
  }

  // YouTube's privacy-enhanced player refuses embeds without a web referrer, which the app's own
  // pages can't send.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://www.youtube-nocookie.com/*'] },
    (details, callback) => {
      details.requestHeaders['Referer'] = 'https://ravenreader.app/'
      callback({ requestHeaders: details.requestHeaders })
    }
  )

  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))

  // The renderer later reports the language it resolved; the menu and the dialogs follow it.
  const language = createMainLanguage(startLocale)
  const menu = createMenuController({
    platform: process.platform,
    dev: is.dev,
    translatorFor,
    install: (template) => Menu.setApplicationMenu(Menu.buildFromTemplate(template)),
    initial: startLocale
  })
  menu.install()
  trace.mark('menu')
  let opened: ReturnType<typeof openProfileSafely>
  try {
    opened = openProfileSafely(join(userData, 'raven'), profile, {
      migrationsFolder: join(app.getAppPath(), 'drizzle')
    })
  } catch (error) {
    // Not even an empty library can start (a broken install, say). Say so, rather than showing nothing.
    console.error(error)
    // In the language read at startup, which is the one the reader chose or their OS uses.
    const { title, content } = startupErrorMessage(translatorFor(startLocale))
    dialog.showErrorBox(title, content)
    app.exit(1)
    return
  }
  const { db, problem } = opened
  trace.mark('database open + migrations')
  // Account sync. The service is created once the secret store exists (below); the repository
  // reports queued read and favourite changes to it through this late-bound reference.
  const sync: { service?: SyncEngineService } = {}
  const library = createLibraryRepository(db, {
    onQueued: (accountIds) => sync.service?.onQueued(accountIds)
  })

  // Background refresh. The timer, the checks and the saving live here so they carry on with no
  // window; parsing runs in a hidden window that reuses the reader's own parser.
  const mainWindows = new Set<BrowserWindow>()
  const emit = broadcaster(() => mainWindows)
  // The bridge answers only the app's own page, in its top frame, in a main window (bridge/trust.ts).
  const isMainWindowSender = (sender: unknown): boolean => {
    const window = BrowserWindow.fromWebContents(sender as Electron.WebContents)
    return window !== null && mainWindows.has(window)
  }
  const bridgeIpc = guardIpc(ipcMain, (event) =>
    isTrustedSender(senderInfoOf(event, isMainWindowSender), PAGE_ORIGIN)
  )
  // A display's resolution or scaling changed: each window's minimum follows its own display.
  screen.on('display-metrics-changed', () => {
    for (const window of mainWindows) fitMinimumSize(window)
  })
  // The renderer reports the header under the Windows caption buttons; only a main window's own
  // buttons are painted.
  registerCapability(
    bridgeIpc,
    BRIDGE.window,
    createWindowHandlers({
      platform: process.platform,
      windowFor: (sender) => {
        const window = BrowserWindow.fromWebContents(sender as Electron.WebContents)
        return window && mainWindows.has(window) ? window : null
      },
      setTitleBarOverlay: (window, overlay) =>
        (window as BrowserWindow).setTitleBarOverlay(overlay),
      log: (message, error) => console.warn(message, error ?? '')
    })
  )
  // Set once narration is wired (below); closing the last window stops it.
  let stopNarration = (): void => {}
  const staticTray = trayAvailableFor(process.platform, process.env)
  let trayFailed = false
  const trayAvailable = (): boolean => staticTray && !trayFailed
  // Nothing is saved this session when the library couldn't be opened normally, so nothing is fetched.
  const refreshEnabled = !problem || (problem.kind === 'corrupt' && !problem.unsaved)

  const parser = createParserSession(() =>
    openWorkerTransport({
      preloadPath: join(__dirname, '../preload/refreshWorker.js'),
      pageUrl: DEV_RENDERER_URL
        ? `${DEV_RENDERER_URL}/refresh-worker.html`
        : appPageUrl('refresh-worker.html')
    })
  )
  const refresh = createRefreshService({
    now: () => new Date(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    initialPrefs: mirror.get('refresh'),
    runnerDeps: {
      feeds: () => library.refreshableFeeds(),
      fetch: fetchText,
      parse: parser.parse,
      record: async (check) => (await library.applyFeedCheck(check)).added
    },
    // Every run, scheduled, from the tray or by hand, syncs the accounts after Local refresh.
    afterRun: () => sync.service?.syncAll() ?? Promise.resolve(),
    loadLastRunAt: () => library.lastRefreshAt(),
    saveLastRunAt: (iso) => library.setLastRefreshAt(iso),
    broadcast: (status) => {
      emit(BRIDGE.refresh, 'onStatus', status)
      // The worker window is only needed during a run.
      if (status.phase === 'idle') parser.close()
    },
    onInvalidCron: (cron) =>
      console.warn(
        `The refresh schedule “${cron}” isn’t valid; checking on the default interval instead.`
      )
  })

  const openMainWindow = (): void => {
    const existing = [...mainWindows][0]
    if (existing) {
      if (existing.isMinimized()) existing.restore()
      existing.focus()
      return
    }
    const window = createWindow(() => {
      mainWindows.delete(window)
      refresh.setWindowOpen(mainWindows.size > 0)
      // No window left to play it: stop reading aloud.
      if (mainWindows.size === 0) stopNarration()
      syncTray()
    })
    mainWindows.add(window)
    refresh.setWindowOpen(true)
    syncTray()
  }
  revealWindow = openMainWindow
  const tray = createTrayController({
    create: () => {
      const spec = trayImageSpec(process.platform)
      const image = nativeImage.createFromPath(spec.asset === 'ico' ? trayIco : icon)
      return new Tray(
        spec.size === null ? image : image.resize({ width: spec.size, height: spec.size })
      )
    },
    buildMenu: (template) => Menu.buildFromTemplate(template),
    labels: () => ({
      open: language.t('tray.open'),
      refreshNow: language.t('tray.refreshNow'),
      quit: language.t('tray.quit'),
      tooltip: 'Raven Reader'
    }),
    actions: {
      open: openMainWindow,
      refreshNow: () => void refresh.refreshNow(),
      quit: () => app.quit()
    },
    clickOpens: process.platform !== 'darwin'
  })
  // The icon is shown only while Raven is running with no window, for the schedule.
  function syncTray(): void {
    const wanted =
      refreshEnabled &&
      mainWindows.size === 0 &&
      shouldKeepRunning({ prefs: mirror.get('refresh'), trayAvailable: trayAvailable() })
    if (!wanted) return tray.hide()
    if (!tray.show()) trayFailed = true
  }
  const noticeStore = createJsonStore(join(userData, 'raven'))
  async function announceBackgroundOnce(): Promise<void> {
    try {
      if ((await noticeStore.read('background-notice')) !== undefined) return
      await noticeStore.write('background-notice', { shown: new Date().toISOString() })
      if (Notification.isSupported()) {
        new Notification({ title: 'Raven Reader', body: language.t('tray.background') }).show()
      }
    } catch (error) {
      console.warn('Couldn’t show the background-refresh notice', error)
    }
  }

  app.on('will-quit', () => {
    refresh.stop()
    sync.service?.stop()
    parser.close()
    tray.hide()
    closeDb(db)
  })
  // The accounts main syncs live in the mirror: saved ones now, the renderer's list when it sends one.
  const isSyncedAccount = (accountId: string): boolean =>
    mirror.get('accounts').some((a) => a.id === accountId && isSyncable(a.service))
  // Each saved credential goes only to the server it was saved for (secretBinding.ts), so a page
  // that rewrote an account's address or the proxy can't have it sent elsewhere. Credentials saved
  // before scopes existed are bound once, on the first launch with scopes, to the settings read
  // off disk before any page has run. The scopes live where the renderer's store can't reach.
  const secretScopes = await loadSecretBinding(secretScopesStore(userData))
  await secretScopes.seed([
    ...savedSlices.accounts.map((account) => ({
      name: `account.${account.id}`,
      scope: accountSecretScope(account)
    })),
    ...(savedSlices.proxy.hasPassword
      ? [{ name: 'proxy.password', scope: proxySecretScope(savedSlices.proxy) }]
      : [])
  ])
  const { secrets } = registerIpc(
    bridgeIpc,
    userData,
    library,
    problem,
    (code) => {
      language.set(code)
      menu.setLanguage(code)
      tray.relabel()
    },
    language.t,
    () => preferredLanguages,
    isSyncedAccount,
    { binding: secretScopes, proxyScope: () => proxySecretScope(mirror.get('proxy')) }
  )
  // The proxy. Every request the main process makes asks this router, and Chromium's own session
  // (images, media, embeds) follows the same choice. The saved choice is read now, before a window
  // exists, so a scheduled refresh with the window closed uses it. The password stays in the keychain
  // and is read when a proxy connection is built.
  const proxy = createProxyRouter({
    getPassword: async (route) =>
      usableProxyPasswordFor(secretScopes, route) ? secrets.get('proxy.password') : undefined,
    resolveSystem: (url) => session.defaultSession.resolveProxy(url)
  })
  proxy.setPrefs(mirror.get('proxy'))
  useProxyRouter(proxy)
  // electron-updater sends its requests through its own partition, opened here with the same
  // options it uses, so the proxy covers update checks and downloads too.
  const proxiedSessions = (): Electron.Session[] => [
    session.defaultSession,
    session.fromPartition(UPDATER_SESSION, { cache: false })
  ]
  const applyProxy = (prefs: ProxyPrefs): Promise<void> => {
    proxy.setPrefs(prefs)
    return applyProxyToSessions(proxiedSessions(), prefs).catch((error: unknown) => {
      console.warn('Couldn’t apply the proxy to the reader’s content and updates', error)
    })
  }
  const proxyApplied = applyProxy(mirror.get('proxy'))
  mirror.subscribe('proxy', (next) => void applyProxy(next))
  registerCapability(
    bridgeIpc,
    BRIDGE.proxy,
    createProxyHandlers((value) => mirror.set('proxy', value))
  )
  // The configured proxy asking for a login; a site's own prompt or any other proxy is left alone.
  // Returns whether it answered.
  const answerProxyLogin = (
    authInfo: Electron.AuthInfo,
    callback: (username?: string, password?: string) => void
  ): boolean => {
    const who = proxyCredentialsFor(mirror.get('proxy'), authInfo)
    if (!who) return false
    void (async () => {
      const password =
        who.needsPassword && usableProxyPassword(secretScopes, mirror.get('proxy'))
          ? await secrets.get('proxy.password').catch(() => undefined)
          : ''
      callback(who.username, password ?? '')
    })()
    return true
  }
  app.on('login', (event, _contents, _request, authInfo, callback) => {
    if (answerProxyLogin(authInfo, callback)) event.preventDefault()
  })
  app.on('will-quit', () => void proxy.close())
  const keychainIsUsable = (): boolean =>
    keychainUsable({
      platform: process.platform,
      encryptionAvailable: safeStorage.isEncryptionAvailable(),
      linuxBackend:
        process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : undefined
    })
  const engine: SyncEngineService = refreshEnabled
    ? createSyncService({
        db,
        providers: PROTOCOLS,
        transportFor: defaultTransportFor,
        readSecret: async (account) =>
          usableAccountSecret(secretScopes, account)
            ? secrets.get(`account.${account.id}`)
            : undefined,
        now: () => new Date(),
        setTimer: (fn, ms) => setTimeout(fn, ms),
        clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
        broadcast: (status) => emit(BRIDGE.sync, 'onStatus', status),
        initialAccounts: mirror.get('accounts')
      })
    : inertSyncService()
  const edits = refreshEnabled
    ? createEditManager({
        db,
        service: engine,
        rulesFor: (accountId) => {
          const account = mirror.get('accounts').find((a) => a.id === accountId)
          return account ? SERVICES[account.service].manage : null
        },
        newId: randomUUID
      })
    : null
  sync.service = engine
  mirror.subscribe('accounts', (next) => engine.setAccounts(next))
  registerCapability(
    bridgeIpc,
    BRIDGE.sync,
    createSyncHandlers({
      service: engine,
      secrets,
      binding: secretScopes,
      accounts: () => mirror.get('accounts'),
      setAccounts: (value) => mirror.set('accounts', value),
      edits,
      keychainUsable: keychainIsUsable
    })
  )
  // AI: the reader's own key, or Ollama on this computer. Calls go from here, never from the renderer, and nothing is sent until
  // the reader acts. The service reads the preferences from the mirror; the renderer reports changes.
  const aiService = createAiService({
    adapters,
    transport: createTransport(),
    local: createLocalTransport(),
    secrets,
    prefs: () => mirror.get('ai'),
    keychainUsable: keychainIsUsable
  })
  const aiJobs = createAiJobs({
    target: () => aiTarget(mirror.get('ai')),
    prepare: aiService.prepare,
    generate: aiService.generate,
    emit: (event) => emit(BRIDGE.ai, 'onJob', event)
  })
  // Catch up reads its articles from the database here, so the renderer never sends article text.
  aiJobs.register(
    'digest',
    createDigestKind({
      items: { unread: (args, limit) => unreadForDigest(db, args, limit) },
      store: { save: (key, row) => saveDigest(db, key, row) }
    })
  )
  // Summarise reads its article from the database here, so the renderer never sends article text.
  aiJobs.register(
    'summary',
    createSummaryKind({
      articles: { read: (id) => articleForSummary(db, id) },
      store: { save: (record) => saveSummary(db, record) }
    })
  )
  mirror.subscribe('ai', aiPrefsListener(aiService, aiJobs))
  registerCapability(
    bridgeIpc,
    BRIDGE.ai,
    createAiHandlers(
      aiService,
      aiJobs,
      { prefs: () => mirror.get('ai'), set: (value) => mirror.set('ai', value) },
      {
        digestLatest: (request) => latestDigest(db, request),
        summaryFor: (id) => summaryFor(db, id)
      }
    )
  )
  app.on('will-quit', () => aiJobs.cancelAll())
  // Listen: reads an article aloud with the active provider's speech model. The audio is kept
  // under userData; the article text is read here, so the renderer never sends it.
  const narration = createNarration({
    userData,
    ai: aiService,
    prefs: () => mirror.get('ai'),
    read: (id) => articleForSummary(db, id),
    emit: (event) => emit(BRIDGE.narration, 'onEvent', event)
  })
  mirror.subscribe('ai', narrationPrefsListener(narration.service))
  registerCapability(bridgeIpc, BRIDGE.narration, narration.handlers)
  stopNarration = () => narration.service.cancelAll()
  app.on('will-quit', () => narration.service.cancelAll())
  // Application updates from GitHub Releases. macOS and the AppImage download quietly and install
  // on restart or quit; a .deb or snap only learns of a new version. Development builds never
  // check unless started with RAVEN_UPDATE_DEV=1.
  let updateKind: InstallKind
  try {
    updateKind = detectInstallKind({
      platform: process.platform,
      isPackaged: app.isPackaged,
      env: process.env,
      windowsStore: process.windowsStore === true,
      hasUpdateConfig: existsSync(join(process.resourcesPath, 'app-update.yml'))
    })
  } catch {
    updateKind = 'unpackaged'
  }
  const savedUpdateState = (await noticeStore.read('update-state').catch(() => undefined)) as
    { lastCheckedAt?: unknown } | undefined
  const updates = createUpdateService({
    kind: updateKind,
    current: app.getVersion(),
    port:
      updateModeFor(updateKind) === 'auto'
        ? createElectronUpdater(electronAutoUpdater(), {
            current: app.getVersion(),
            dev: !app.isPackaged,
            onLogin: (authInfo, callback) => {
              if (!answerProxyLogin(authInfo, callback)) callback()
            }
          })
        : undefined,
    latestVersion: createLatestVersion(fetchText),
    prefs: mirror.get('updates'),
    lastCheckedAt:
      typeof savedUpdateState?.lastCheckedAt === 'string' ? savedUpdateState.lastCheckedAt : null,
    saveLastCheckedAt: (iso) => {
      noticeStore.write('update-state', { lastCheckedAt: iso }).catch((error: unknown) => {
        console.warn('Couldn’t save when updates were last checked', error)
      })
    },
    proxyBlocked: () => proxyBlocked(mirror.get('proxy')),
    now: () => new Date(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    broadcast: (status) => {
      emit(BRIDGE.update, 'onStatus', status)
    },
    log: (message, error) => console.warn(message, error ?? '')
  })
  mirror.subscribe('updates', (next) => updates.setPrefs(next))
  registerCapability(
    bridgeIpc,
    BRIDGE.update,
    createUpdateHandlers(
      updates,
      (url) => shell.openExternal(url),
      (value) => mirror.set('updates', value)
    )
  )
  app.on('will-quit', () => updates.stop())
  mirror.subscribe('refresh', (next) => {
    refresh.setPrefs(next)
    syncTray()
  })
  registerCapability(
    bridgeIpc,
    BRIDGE.refresh,
    createRefreshHandlers(refresh, (value) => mirror.set('refresh', value))
  )
  trace.mark('services + IPC registered')
  await proxyApplied
  trace.mark('proxy applied')
  openMainWindow()
  trace.mark('window created')
  if (refreshEnabled) {
    void refresh.start()
    powerMonitor.on('resume', () => refresh.resume())
    powerMonitor.on('resume', () => engine.cameOnline())
  }
  updates.start()
  powerMonitor.on('resume', () => updates.resume())

  app.on('activate', () => {
    if (mainWindows.size === 0) openMainWindow()
  })

  app.on('window-all-closed', () => {
    const quit = quitWhenLastWindowCloses({
      platform: process.platform,
      prefs: mirror.get('refresh'),
      trayAvailable: trayAvailable() && refreshEnabled
    })
    if (quit) return app.quit()
    if (
      shouldKeepRunning({
        prefs: mirror.get('refresh'),
        trayAvailable: trayAvailable() && refreshEnabled
      })
    ) {
      void announceBackgroundOnce()
    }
  })
})
