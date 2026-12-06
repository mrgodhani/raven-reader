// @vitest-environment node
import { afterEach } from 'vitest'
import { runBackendContract } from '../../shared/backendContract'
import { closeDb, openDb, type Db } from './index'
import { createLibraryRepository } from './repository'
import { seedLibrary } from './seed'

const opened: Db[] = []
afterEach(() => {
  for (const db of opened.splice(0)) closeDb(db)
})

runBackendContract('SQLite repository', async (fixture) => {
  const db = openDb(':memory:')
  opened.push(db)
  seedLibrary(db, fixture)
  return createLibraryRepository(db)
})
