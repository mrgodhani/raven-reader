// The Electron half of the parser: a hidden, sandboxed window that loads the refresh-worker page.
// Everything with logic in it is in parser.ts; this file only creates, wires and destroys the window,
// and is checked by the smoke test in tasks/plan-feed-refresh.md.
import { BrowserWindow, ipcMain, type IpcMainEvent } from 'electron'
import { originOf } from '../appUrl'
import { transportFor, type Channel, type ParserTransport, type WorkerResult } from './parser'

/** The worker's own session. index.ts serves app:// in it and refuses it every permission. */
export const WORKER_PARTITION = 'raven-refresh-worker'

export interface WorkerWindowOptions {
  preloadPath: string
  /** The page's address: the dev server's, or `app://raven/refresh-worker.html` in a build. */
  pageUrl: string
  readyTimeoutMs?: number
}

export function openWorkerTransport(options: WorkerWindowOptions): Promise<ParserTransport> {
  const { preloadPath, pageUrl, readyTimeoutMs = 10_000 } = options
  const window = new BrowserWindow({
    show: false,
    width: 1,
    height: 1,
    webPreferences: {
      preload: preloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      // Its own storage, and timers that keep running while nothing is on screen.
      partition: WORKER_PARTITION,
      backgroundThrottling: false
    }
  })
  const contents = window.webContents

  // The page only parses text it is handed: nothing but its own origin (app://raven, or the dev
  // server and its hot-reload socket), no navigation, no popups.
  const allowed = originOf(pageUrl)
  contents.session.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url
    const origin = originOf(url.replace(/^ws/, 'http'))
    const ok = url.startsWith('devtools://') || (allowed !== null && origin === allowed)
    callback({ cancel: !ok })
  })
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => event.preventDefault())

  let listener: (result: WorkerResult) => void = () => {}
  const onResult = (event: IpcMainEvent, message: unknown): void => {
    if (event.sender !== contents) return
    if (typeof message !== 'object' || message === null) return
    const m = message as Partial<WorkerResult>
    if (typeof m.id !== 'number') return
    listener({
      id: m.id,
      ...(m.result !== undefined ? { result: m.result } : {}),
      ...(typeof m.error === 'string' ? { error: m.error } : {})
    })
  }
  ipcMain.on('refresh-worker:result', onResult)

  const channel: Channel = {
    post: (message) => {
      if (!contents.isDestroyed()) contents.send('refresh-worker:parse', message)
    },
    onResult: (cb) => {
      listener = cb
    },
    destroy: () => {
      ipcMain.removeListener('refresh-worker:result', onResult)
      if (!window.isDestroyed()) window.destroy()
    }
  }

  return new Promise<ParserTransport>((resolve, reject) => {
    const fail = (reason: string): void => {
      ipcMain.removeListener('refresh-worker:ready', onReady)
      clearTimeout(timer)
      channel.destroy()
      reject(new Error(reason))
    }
    const onReady = (event: IpcMainEvent): void => {
      if (event.sender !== contents) return
      ipcMain.removeListener('refresh-worker:ready', onReady)
      clearTimeout(timer)
      resolve(transportFor(channel))
    }
    const timer = setTimeout(() => fail('The refresh worker did not start'), readyTimeoutMs)
    ipcMain.on('refresh-worker:ready', onReady)
    contents.once('did-fail-load', (_e, _code, description) => fail(`Load failed: ${description}`))
    contents.once('render-process-gone', () => fail('The refresh worker crashed'))
    const load = window.loadURL(pageUrl)
    load.catch((error: unknown) => fail(error instanceof Error ? error.message : 'Load failed'))
  })
}
