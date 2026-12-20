import type { LibraryBackend, LibraryProblem, RavenApi } from '@shared/types'
import { createSampleLibrary } from '@shared/sample'
import { bridge } from './bridge/port'
import { createMemoryLibrary } from './libraryBackend'
import { createLocalStorageBackend, type StorageBackend } from './persist'

// What is left here is the library, the platform and the OS languages. Everything else the
// renderer asks of the main process goes through the port (`lib/bridge/port.ts`).

/**
 * The preload bridge, or undefined when running in a plain browser (dev:web, screenshots). Only
 * this file reads it now; declared capabilities come from `bridge()`.
 */
export function ravenApi(): RavenApi | undefined {
  return (window as unknown as { api?: RavenApi }).api
}

/** The JSON document store: main's under Electron, localStorage under dev:web. */
export function defaultBackend(): StorageBackend {
  return bridge().store
}

/**
 * Wraps the bridge so every argument is plain data. Pinia state and other reactive objects are
 * Proxies, which Electron's IPC can't clone ("An object could not be cloned").
 */
export function plainLibrary(library: LibraryBackend): LibraryBackend {
  const plain = <T>(value: T): T =>
    value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)
  // A plain object, not a Proxy: a Proxy would answer `then` and be mistaken for a promise.
  return Object.fromEntries(
    Object.entries(library).map(([name, method]) => [
      name,
      (...args: unknown[]) => (method as (...a: unknown[]) => unknown)(...args.map(plain))
    ])
  ) as unknown as LibraryBackend
}

/**
 * The library the reader works with: SQLite in the main process under Electron, and the in-memory
 * library (saved to localStorage, seeded with the sample library) under dev:web and in tests.
 */
export function defaultLibraryBackend(): Promise<LibraryBackend & { flush?: () => Promise<void> }> {
  const api = ravenApi()
  if (api?.library) return Promise.resolve(plainLibrary(api.library))
  return createMemoryLibrary({ storage: createLocalStorageBackend(), seed: createSampleLibrary })
}

/** Why the library opened empty or fresh (Electron only); null when it opened normally. */
export async function libraryProblem(): Promise<LibraryProblem | null> {
  return (await ravenApi()?.libraryProblem?.()) ?? null
}

let platformOverride: RavenApi['platform'] | null = null

/**
 * Development only: the dev preview's `?platform=` pretends to be another platform. Ignored in a
 * production build, so it can never change what a shipped app reports.
 */
export function setPlatformOverride(value: RavenApi['platform'] | null): void {
  if (!import.meta.env.DEV) return
  platformOverride = value
}

export function platform(): RavenApi['platform'] {
  return platformOverride ?? ravenApi()?.platform ?? 'web'
}

const browserLanguages = (): readonly string[] => [...(navigator.languages ?? [])]

/** The OS's preferred languages, most preferred first; the browser's under dev:web or on failure. */
export async function preferredLanguages(): Promise<readonly string[]> {
  try {
    return await bridge().language.preferred()
  } catch (error) {
    console.error('Could not read the OS languages', error)
    return browserLanguages()
  }
}
