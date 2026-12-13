// The two document-store calls the renderer may make. Kept free of Electron imports so it can be
// tested in plain Node; ipc.ts registers these on ipcMain.
const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024

export interface DocumentStore {
  read(key: string): Promise<unknown>
  write(key: string, value: unknown): Promise<void>
}

export interface StoreHandlers {
  read(key: unknown): Promise<unknown>
  write(key: unknown, value: unknown): Promise<void>
}

// `secrets` is the secret store's own file; a document may never read or overwrite it. The
// `Document too large` message is matched by the renderer's `saveErrors.ts`, so keep it exact.
export function createStoreHandlers(store: DocumentStore): StoreHandlers {
  return {
    async read(key) {
      if (typeof key !== 'string' || key === 'secrets') throw new Error('Invalid key')
      return store.read(key)
    },
    async write(key, value) {
      if (typeof key !== 'string' || key === 'secrets') throw new Error('Invalid key')
      if (JSON.stringify(value).length > MAX_DOCUMENT_BYTES) throw new Error('Document too large')
      return store.write(key, value)
    }
  }
}
