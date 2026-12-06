export interface StorageBackend {
  read(key: string): Promise<unknown>
  write(key: string, value: unknown): Promise<void>
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Overlays saved data on the current defaults. Keys the app no longer knows are dropped,
 * new keys get their default, and values of the wrong type fall back. An empty default
 * object marks a free-form record, which is taken whole.
 */
export function mergeWithDefaults<T>(defaults: T, saved: unknown): T {
  if (Array.isArray(defaults)) return (Array.isArray(saved) ? saved : defaults) as T
  if (isPlainObject(defaults)) {
    if (!isPlainObject(saved)) return structuredClone(defaults)
    if (Object.keys(defaults).length === 0) return structuredClone(saved) as T
    const out: Record<string, unknown> = {}
    for (const [key, def] of Object.entries(defaults)) {
      out[key] = mergeWithDefaults(def, saved[key])
    }
    return out as T
  }
  if (defaults === null) return (saved === undefined ? null : saved) as T
  return (typeof saved === typeof defaults ? saved : defaults) as T
}

export interface Persistence<T> {
  load(): Promise<T>
  save(value: T): void
  flush(): Promise<void>
}

export function createPersistence<T>(options: {
  key: string
  defaults: T
  backend: StorageBackend
  debounceMs?: number
  onError?: (error: unknown) => void
}): Persistence<T> {
  const { key, defaults, backend, debounceMs = 250, onError = (e) => console.error(e) } = options
  let pending: { value: T } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let inflight: Promise<void> = Promise.resolve()

  const write = (): Promise<void> => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!pending) return inflight
    const { value } = pending
    pending = null
    inflight = inflight
      .then(() => backend.write(key, JSON.parse(JSON.stringify(value))))
      .catch(onError)
    return inflight
  }

  return {
    async load() {
      try {
        return mergeWithDefaults(defaults, await backend.read(key))
      } catch (error) {
        onError(error)
        return structuredClone(defaults)
      }
    },
    save(value) {
      pending = { value }
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void write(), debounceMs)
    },
    flush: write
  }
}

export function createMemoryBackend(initial: Record<string, unknown> = {}): StorageBackend {
  const data = new Map(Object.entries(structuredClone(initial)))
  return {
    async read(key) {
      return structuredClone(data.get(key))
    },
    async write(key, value) {
      data.set(key, structuredClone(value))
    }
  }
}

/** Browser fallback when the app runs outside Electron (dev:web, screenshots). */
export function createLocalStorageBackend(prefix = 'raven:'): StorageBackend {
  return {
    async read(key) {
      const raw = localStorage.getItem(prefix + key)
      if (raw === null) return undefined
      try {
        return JSON.parse(raw)
      } catch {
        return undefined
      }
    },
    async write(key, value) {
      localStorage.setItem(prefix + key, JSON.stringify(value))
    }
  }
}
