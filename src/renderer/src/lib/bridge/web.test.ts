import { afterEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { bridge } from './port'
import { WEB_UPDATE_STATUS } from './web'

// What each moved capability answers with no `window.api`: the dev:web answers that backend.ts
// used to give, now reached through the port.

describe('language.set outside and inside the desktop app', () => {
  const stubApi = (api: Record<string, unknown> | undefined): void => {
    ;(window as unknown as { api?: unknown }).api = api
  }

  afterEach(() => stubApi(undefined))

  it('sends the resolved language over the bridge', async () => {
    const set = vi.fn(async () => {})
    stubApi({ language: { set } })
    await bridge().language.set('de')
    expect(set).toHaveBeenCalledWith('de')
  })

  it('does nothing without a bridge', async () => {
    await expect(bridge().language.set('de')).resolves.toBeUndefined()
  })

  it('lets a bridge failure reach the caller', async () => {
    stubApi({
      language: {
        set: async () => {
          throw new Error('ipc down')
        }
      }
    })
    await expect(bridge().language.set('de')).rejects.toThrow('ipc down')
  })
})

describe('net.fetchText outside the desktop app', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('says fetching needs the desktop app, as a code', async () => {
    ;(window as unknown as { api?: unknown }).api = undefined
    vi.stubEnv('DEV', false)
    expect(await bridge().net.fetchText('https://site.example/feed')).toEqual({
      ok: false,
      status: 0,
      url: 'https://site.example/feed',
      contentType: '',
      body: '',
      error: { code: 'needs-desktop' }
    })
  })
})

describe('net.fetchText on the dev:web route', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('sends expect=page to the dev route, and only when asked', async () => {
    ;(window as unknown as { api?: unknown }).api = undefined
    vi.stubEnv('DEV', true)
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        calls.push(input)
        return { json: async () => ({ ok: true }) }
      })
    )
    await bridge().net.fetchText('https://site.example/post', { expect: 'page' })
    await bridge().net.fetchText('https://site.example/feed')
    expect(new URL(calls[0], 'http://x').searchParams.get('expect')).toBe('page')
    expect(new URL(calls[1], 'http://x').searchParams.has('expect')).toBe(false)
  })
})

describe('net.fetchText on the dev:web route, in detail', () => {
  const noApi = (): void => {
    ;(window as unknown as { api?: unknown }).api = undefined
  }
  const stubFetch = (): ReturnType<typeof vi.fn> => {
    const fetchMock = vi.fn<(input: string) => Promise<{ json: () => Promise<unknown> }>>(
      async () => ({
        json: async () => ({ ok: true, n: 1 })
      })
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    window.history.replaceState(null, '', '/')
  })

  it('asks the route with the address, timeout and private flag, and returns its JSON', async () => {
    noApi()
    vi.stubEnv('DEV', true)
    const fetchMock = stubFetch()
    expect(await bridge().net.fetchText('https://site.example/feed?a=1&b=2')).toEqual({
      ok: true,
      n: 1
    })
    const [path] = fetchMock.mock.calls[0] as [string]
    expect(path.startsWith('/__raven/fetch?')).toBe(true)
    const params = new URL(path, 'http://x').searchParams
    expect(params.get('url')).toBe('https://site.example/feed?a=1&b=2')
    expect(params.get('timeoutMs')).toBe('15000')
    expect(params.get('allowPrivate')).toBe('0')

    await bridge().net.fetchText('http://192.168.1.2/feed', { timeoutMs: 3000, allowPrivate: true })
    const second = new URL((fetchMock.mock.calls[1] as [string])[0], 'http://x').searchParams
    expect(second.get('timeoutMs')).toBe('3000')
    expect(second.get('allowPrivate')).toBe('1')
  })

  it('waits for ?fetchdelay, at most 60 seconds', async () => {
    noApi()
    vi.stubEnv('DEV', true)
    vi.useFakeTimers()
    const fetchMock = stubFetch()
    window.history.replaceState(null, '', '/?fetchdelay=8000')
    const pending = bridge().net.fetchText('https://site.example/feed')
    await vi.advanceTimersByTimeAsync(7_999)
    expect(fetchMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await pending
    expect(fetchMock).toHaveBeenCalledTimes(1)

    window.history.replaceState(null, '', '/?fetchdelay=999999')
    const capped = bridge().net.fetchText('https://site.example/feed')
    await vi.advanceTimersByTimeAsync(59_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await capped
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('makes no request in a build that is not a development build', async () => {
    noApi()
    vi.stubEnv('DEV', false)
    const fetchMock = stubFetch()
    expect(await bridge().net.fetchText('https://site.example/feed')).toMatchObject({
      ok: false,
      error: { code: 'needs-desktop' }
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('opml.open outside the desktop app', () => {
  const noApi = (): void => {
    ;(window as unknown as { api?: unknown }).api = undefined
  }
  const stubInput = (act: (input: HTMLInputElement) => void): HTMLInputElement[] => {
    const inputs: HTMLInputElement[] = []
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
      this: HTMLInputElement
    ) {
      inputs.push(this)
      act(this)
    })
    return inputs
  }

  afterEach(() => vi.restoreAllMocks())

  it('asks for an OPML or XML file and reads the one chosen', async () => {
    noApi()
    const inputs = stubInput((input) => {
      const file = new File(['<opml/>'], 'subs.opml')
      Object.defineProperty(input, 'files', { value: [file] })
      input.dispatchEvent(new Event('change'))
    })
    expect(await bridge().opml.open()).toEqual({ ok: true, name: 'subs.opml', text: '<opml/>' })
    expect(inputs[0].type).toBe('file')
    expect(inputs[0].accept).toBe('.opml,.xml,text/xml,application/xml')
  })

  it('reports canceled when no file was chosen', async () => {
    noApi()
    stubInput((input) => {
      Object.defineProperty(input, 'files', { value: [] })
      input.dispatchEvent(new Event('change'))
    })
    expect(await bridge().opml.open()).toEqual({ ok: false, error: 'canceled' })
  })

  it('reports canceled when the dialog is dismissed', async () => {
    noApi()
    stubInput((input) => input.dispatchEvent(new Event('cancel')))
    expect(await bridge().opml.open()).toEqual({ ok: false, error: 'canceled' })
  })

  it('refuses a file over 5 MB as too large', async () => {
    noApi()
    stubInput((input) => {
      const file = new File(['x'], 'big.opml')
      Object.defineProperty(file, 'size', { value: 5 * 1024 * 1024 + 1 })
      Object.defineProperty(input, 'files', { value: [file] })
      input.dispatchEvent(new Event('change'))
    })
    expect(await bridge().opml.open()).toEqual({ ok: false, error: 'too-large' })
  })
})

describe('shell.openExternal, opml.showSaved and store outside the desktop app', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    ;(window as unknown as { api?: unknown }).api = undefined
  })

  it('opens a new tab that cannot reach back, and says it opened', async () => {
    ;(window as unknown as { api?: unknown }).api = undefined
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    expect(await bridge().shell.openExternal('https://site.example/a')).toBe(true)
    expect(open).toHaveBeenCalledWith('https://site.example/a', '_blank', 'noopener,noreferrer')
  })

  it('shows nothing and does not fail', async () => {
    ;(window as unknown as { api?: unknown }).api = undefined
    await expect(bridge().opml.showSaved()).resolves.toBeUndefined()
  })

  it('keeps documents in localStorage under the raven: prefix', async () => {
    ;(window as unknown as { api?: unknown }).api = undefined
    const backend = bridge().store
    await backend.write('settings', { a: 1 })
    expect(Object.keys(localStorage).some((k) => k.startsWith('raven:'))).toBe(true)
    expect(await backend.read('settings')).toEqual({ a: 1 })
  })
})

describe('opml.save outside the desktop app', () => {
  afterEach(() => vi.restoreAllMocks())

  it('downloads under a name without the isolation characters a right-to-left date carries', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    let downloaded = ''
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloaded = this.download
    })
    const name = `Raven ${String.fromCharCode(0x2068)}2026-11-30${String.fromCharCode(0x2069)}.opml`
    const result = await bridge().opml.save('<opml/>', name)
    expect(downloaded).toBe('Raven 2026-11-30.opml')
    expect(result).toEqual({ ok: true, path: 'Raven 2026-11-30.opml' })
  })

  it('releases the object URL a little later', async () => {
    vi.useFakeTimers()
    const revoke = vi.fn()
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = revoke
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    await bridge().opml.save('<opml/>', 'subscriptions.opml')
    expect(revoke).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(revoke).toHaveBeenCalledWith('blob:x')
    vi.useRealTimers()
  })

  it('leaves an ordinary name as it is', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    expect(await bridge().opml.save('<opml/>', 'subscriptions.opml')).toEqual({
      ok: true,
      path: 'subscriptions.opml'
    })
  })
})

describe('the update bridge through the port', () => {
  afterEach(() => {
    delete (window as unknown as { api?: unknown }).api
  })

  it('is a stub outside the desktop app: disabled, and every action does nothing', async () => {
    const update = bridge().update
    expect(await update.status()).toEqual(WEB_UPDATE_STATUS)
    expect(await update.check()).toBeUndefined()
    expect(await update.install()).toBeUndefined()
    expect(await update.setPrefs({ autoCheck: false })).toBeUndefined()
    expect(await update.openReleasePage()).toBeUndefined()
    expect(update.onStatus(() => {})()).toBeUndefined()
  })

  it('hands the real bridge its prefs as plain data (main’s mirror drops any extra field)', async () => {
    const setPrefs = vi.fn(async (prefs: unknown) => void structuredClone(prefs))
    ;(window as unknown as { api: unknown }).api = { update: { setPrefs } }
    const prefs = reactive({ autoCheck: false, extra: 1 })
    await bridge().update.setPrefs(prefs as never)
    expect(setPrefs).toHaveBeenCalledWith({ autoCheck: false, extra: 1 })
  })
})

describe('shell.share and secrets outside the desktop app', () => {
  afterEach(() => {
    ;(window as unknown as { api?: unknown }).api = undefined
  })

  it('has no share menu, so the caller copies the link instead', async () => {
    expect(await bridge().shell.share({ title: 'T', url: 'https://site.example/a' })).toBe(
      'unsupported'
    )
  })

  it('has no secret store: the port gives null, and a caller says so', () => {
    expect(bridge().secrets).toBeNull()
  })

  it('answers language.preferred with a copy of the browser’s languages', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['fr', 'en'])
    const result = await bridge().language.preferred()
    expect(result).toEqual(['fr', 'en'])
    expect(result).not.toBe(navigator.languages)
    vi.restoreAllMocks()
  })
})
