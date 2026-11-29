import type {
  FetchOptions,
  FetchResult,
  OpenFileResult,
  RavenApi,
  SaveFileResult
} from '@shared/types'
import { createLocalStorageBackend, type StorageBackend } from './persist'

/** The preload bridge, or undefined when running in a plain browser (dev:web, screenshots). */
export function ravenApi(): RavenApi | undefined {
  return (window as unknown as { api?: RavenApi }).api
}

export function defaultBackend(): StorageBackend {
  return ravenApi()?.store ?? createLocalStorageBackend()
}

export function platform(): RavenApi['platform'] {
  return ravenApi()?.platform ?? 'web'
}

/** Opens a link in the system browser; falls back to a new tab outside Electron. */
export async function openExternal(url: string): Promise<boolean> {
  const api = ravenApi()
  if (api) return api.openExternal(url)
  window.open(url, '_blank', 'noopener,noreferrer')
  return true
}

/** GET a page or feed. Runs in the main process (no CORS, no cookies); dev:web uses a dev-server route. */
export async function fetchText(url: string, options: FetchOptions = {}): Promise<FetchResult> {
  const api = ravenApi()
  if (api?.fetchText) return api.fetchText(url, options)
  if (import.meta.env.DEV) {
    // ?fetchdelay=<ms> slows dev:web fetches, so screenshots can catch an import mid-run.
    const delay = Number(new URLSearchParams(location.search).get('fetchdelay')) || 0
    if (delay) await new Promise((resolve) => setTimeout(resolve, Math.min(delay, 60_000)))
    const query = new URLSearchParams({
      url,
      timeoutMs: String(options.timeoutMs ?? 15_000),
      allowPrivate: options.allowPrivate ? '1' : '0'
    })
    const res = await fetch(`/__raven/fetch?${query}`)
    return (await res.json()) as FetchResult
  }
  return {
    ok: false,
    status: 0,
    url,
    contentType: '',
    body: '',
    error: 'Fetching needs the desktop app.'
  }
}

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

/** Shows the system open dialog for an OPML file (a file input outside Electron). */
export function openOpmlFile(): Promise<OpenFileResult> {
  const api = ravenApi()
  if (api?.openOpml) return api.openOpml()
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.opml,.xml,text/xml,application/xml'
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      resolve(file ? readPickedFile(file) : { ok: false, error: 'canceled' })
    })
    input.addEventListener('cancel', () => resolve({ ok: false, error: 'canceled' }))
    input.click()
  })
}

/** Shows the system save dialog for an export (a download outside Electron). */
export async function saveOpmlFile(text: string, suggestedName: string): Promise<SaveFileResult> {
  const api = ravenApi()
  if (api?.saveOpml) return api.saveOpml(text, suggestedName)
  const url = URL.createObjectURL(new Blob([text], { type: 'text/x-opml' }))
  const link = document.createElement('a')
  link.href = url
  link.download = suggestedName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { ok: true, path: suggestedName }
}

export async function showSavedFile(): Promise<void> {
  await ravenApi()?.showSavedFile?.()
}
