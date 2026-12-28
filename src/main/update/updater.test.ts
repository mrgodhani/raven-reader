// @vitest-environment node
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { UPDATER_SESSION, createElectronUpdater, type AutoUpdaterLike } from './updater'

function fakeAutoUpdater(
  result: Awaited<ReturnType<AutoUpdaterLike['checkForUpdates']>> = null
): AutoUpdaterLike &
  EventEmitter & {
    quitAndInstall: ReturnType<typeof vi.fn>
    checkForUpdates: ReturnType<typeof vi.fn>
  } {
  const emitter = new EventEmitter()
  return Object.assign(emitter, {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowDowngrade: true,
    allowPrerelease: true,
    forceDevUpdateConfig: false,
    logger: null as unknown,
    requestHeaders: null as AutoUpdaterLike['requestHeaders'],
    checkForUpdates: vi.fn(async () => result),
    quitAndInstall: vi.fn()
  })
}

const events = () => ({ onProgress: vi.fn(), onDownloaded: vi.fn(), onError: vi.fn() })

describe('createElectronUpdater', () => {
  it('downloads automatically, installs on quit, and never downgrades', () => {
    const updater = fakeAutoUpdater()
    createElectronUpdater(updater, { current: '2.0.0', dev: false })
    expect(updater.autoDownload).toBe(true)
    expect(updater.autoInstallOnAppQuit).toBe(true)
    expect(updater.allowDowngrade).toBe(false)
    expect(updater.forceDevUpdateConfig).toBe(false)
    expect(updater.logger).not.toBeNull()
  })

  it('keeps a stable install off pre-releases', () => {
    const updater = fakeAutoUpdater()
    createElectronUpdater(updater, { current: '2.0.0', dev: false })
    expect(updater.allowPrerelease).toBe(false)
  })

  it('leaves a pre-release install on electron-updater’s default', () => {
    const updater = fakeAutoUpdater()
    createElectronUpdater(updater, { current: '2.1.0-beta.1', dev: false })
    expect(updater.allowPrerelease).toBe(true)
  })

  it('reads dev-app-update.yml only for RAVEN_UPDATE_DEV', () => {
    const updater = fakeAutoUpdater()
    createElectronUpdater(updater, { current: '2.0.0', dev: true })
    expect(updater.forceDevUpdateConfig).toBe(true)
  })

  it('reports the newer version and quietly handles its download promise', async () => {
    const download = Promise.reject(new Error('reported through the error event'))
    const updater = fakeAutoUpdater({
      isUpdateAvailable: true,
      updateInfo: { version: '2.1.0' },
      downloadPromise: download
    })
    const port = createElectronUpdater(updater, { current: '2.0.0', dev: false })
    expect(await port.check()).toEqual({ version: '2.1.0' })
    // No unhandled rejection: the failure reaches the service through the 'error' event.
    await expect(download.catch(() => 'handled')).resolves.toBe('handled')
  })

  it('reports nothing when there is no newer version, or the updater is inactive', async () => {
    const none = fakeAutoUpdater({
      isUpdateAvailable: false,
      updateInfo: { version: '2.0.0' }
    })
    expect(await createElectronUpdater(none, { current: '2.0.0', dev: false }).check()).toBeNull()
    const inactive = fakeAutoUpdater(null)
    expect(
      await createElectronUpdater(inactive, { current: '2.0.0', dev: false }).check()
    ).toBeNull()
  })

  it('passes a failed check on as a rejection', async () => {
    const updater = fakeAutoUpdater()
    updater.checkForUpdates.mockRejectedValueOnce(new Error('net::ERR_INTERNET_DISCONNECTED'))
    const port = createElectronUpdater(updater, { current: '2.0.0', dev: false })
    await expect(port.check()).rejects.toThrow('net::ERR_INTERNET_DISCONNECTED')
  })

  it('translates progress, downloaded and error events', () => {
    const updater = fakeAutoUpdater()
    const port = createElectronUpdater(updater, { current: '2.0.0', dev: false })
    const on = events()
    port.on(on)
    updater.emit('download-progress', { percent: 42.5, transferred: 1, total: 2 })
    updater.emit('update-downloaded', { version: '2.1.0' })
    const failure = new Error('x')
    updater.emit('error', failure)
    expect(on.onProgress).toHaveBeenCalledWith(42.5)
    expect(on.onDownloaded).toHaveBeenCalledWith('2.1.0')
    expect(on.onError).toHaveBeenCalledWith(failure)
  })

  it('restarts into the update and relaunches', () => {
    const updater = fakeAutoUpdater()
    createElectronUpdater(updater, { current: '2.0.0', dev: false }).quitAndInstall()
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true)
  })

  it('hands a proxy’s request for credentials to the caller', () => {
    const updater = fakeAutoUpdater()
    const onLogin = vi.fn()
    createElectronUpdater(updater, { current: '2.0.0', dev: false, onLogin })
    const callback = vi.fn()
    const authInfo = {
      isProxy: true,
      host: 'proxy.example',
      port: 8080,
      scheme: 'basic',
      realm: ''
    }
    updater.emit('login', authInfo, callback)
    expect(onLogin).toHaveBeenCalledWith(authInfo, callback)
  })

  it('cancels a credentials request when nobody answers it', () => {
    const updater = fakeAutoUpdater()
    createElectronUpdater(updater, { current: '2.0.0', dev: false })
    const callback = vi.fn()
    updater.emit('login', { isProxy: true }, callback)
    expect(callback).toHaveBeenCalledWith()
  })

  it('never sends the per-install ID electron-updater makes', async () => {
    const updater = fakeAutoUpdater()
    createElectronUpdater(updater, { current: '2.0.0', dev: false })
    // The library's own code for a check, so a release that renames the header fails here.
    const { AppUpdater } = createRequire(import.meta.url)('electron-updater/out/AppUpdater')
    const setRequestHeaders = vi.fn()
    const client = { setRequestHeaders, getLatestVersion: async () => ({ version: '2.0.0' }) }
    await AppUpdater.prototype.getUpdateInfoAndProvider.call({
      app: { whenReady: async () => {} },
      clientPromise: Promise.resolve(client),
      stagingUserIdPromise: { value: Promise.resolve('unique-to-this-install') },
      requestHeaders: updater.requestHeaders,
      computeFinalHeaders: AppUpdater.prototype.computeFinalHeaders
    })
    expect(setRequestHeaders).toHaveBeenCalledOnce()
    expect(JSON.stringify(setRequestHeaders.mock.calls)).not.toContain('unique-to-this-install')
  })

  it('names the Chromium partition electron-updater downloads through', () => {
    const { NET_SESSION_NAME } = createRequire(import.meta.url)(
      'electron-updater/out/electronHttpExecutor'
    )
    expect(UPDATER_SESSION).toBe(NET_SESSION_NAME)
  })
})
