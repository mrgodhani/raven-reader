import type { LibraryBackend } from '@shared/types'
import { createSampleLibrary } from '@shared/sample'
import { createMemoryLibrary, type MemoryLibrary } from './libraryBackend'
import { createMemoryBackend, type StorageBackend } from './persist'

/** The in-memory library seeded with the sample data: what dev:web shows and what tests start from. */
export function sampleLibraryBackend(
  storage: StorageBackend = createMemoryBackend()
): Promise<MemoryLibrary> {
  return createMemoryLibrary({ storage, seed: createSampleLibrary, debounceMs: 0 })
}

export type { LibraryBackend }
