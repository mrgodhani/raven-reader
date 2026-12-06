// What to do when the library can't be opened. The app must still start, and the reader's data
// must never be deleted: a damaged file is renamed aside and kept, and anything else (another
// process holding the file, an unwritable folder) leaves the file alone and runs on an empty
// library that isn't saved, with a notice the reader can't miss.
import { existsSync, renameSync } from 'fs'
import { join } from 'path'
import type { LibraryProblem } from '../../shared/types'
import { openDb, type Db, type OpenDbOptions } from './index'
import {
  openProfile,
  PROFILE_FILES,
  ProfileMismatchError,
  type OpenedProfile,
  type ProfileName
} from './profile'

export interface SafelyOpenedProfile extends Omit<OpenedProfile, 'file'> {
  /** The file in use, or ':memory:' when the library couldn't be opened and nothing is saved. */
  file: string
  /** Null when everything opened normally. */
  problem: LibraryProblem | null
}

export function classify(error: unknown): LibraryProblem['kind'] {
  if (error instanceof ProfileMismatchError) return 'wrong-profile'
  // Drizzle wraps the driver's error ("Failed to run the query") and keeps it as `cause`.
  for (let e: unknown = error, depth = 0; e && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string') {
      if (code === 'SQLITE_NOTADB' || code.startsWith('SQLITE_CORRUPT')) return 'corrupt'
      if (code.startsWith('SQLITE_BUSY') || code.startsWith('SQLITE_LOCKED')) return 'locked'
    }
    e = (e as { cause?: unknown }).cause
  }
  return 'unavailable'
}

/**
 * Renames the database and its write-ahead files to `<file>.corrupt-<time>`, never over an
 * earlier one. All or nothing: if one rename fails, the ones already done are undone, so a stale
 * write-ahead file is never left beside a new database.
 */
export function keepAside(file: string, now: Date): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  let target = `${file}.corrupt-${stamp}`
  for (let n = 2; existsSync(target); n++) target = `${file}.corrupt-${stamp}-${n}`
  const done: string[] = []
  try {
    for (const suffix of ['-wal', '-shm', '']) {
      if (!existsSync(file + suffix)) continue
      renameSync(file + suffix, target + suffix)
      done.push(suffix)
    }
  } catch (error) {
    for (const suffix of done.reverse()) renameSync(target + suffix, file + suffix)
    throw error
  }
  return target
}

function emptyLibrary(options: OpenDbOptions): Db {
  return openDb(':memory:', options)
}

export function openProfileSafely(
  dir: string,
  profile: ProfileName,
  options: OpenDbOptions = {},
  now: () => Date = () => new Date(),
  open: typeof openProfile = openProfile
): SafelyOpenedProfile {
  try {
    return { ...open(dir, profile, options), problem: null }
  } catch (error) {
    console.error(error)
    const kind = classify(error)
    if (kind === 'corrupt') {
      const file = join(dir, PROFILE_FILES[profile])
      let keptAs: string
      try {
        keptAs = keepAside(file, now())
      } catch (moveError) {
        // Couldn't move it: leave it exactly where it is.
        console.error(moveError)
        return {
          db: emptyLibrary(options),
          profile,
          file: ':memory:',
          problem: { kind: 'unavailable' }
        }
      }
      try {
        return { ...open(dir, profile, options), problem: { kind, keptAs } }
      } catch (retry) {
        // The damaged file is safe, but a new one couldn't be started: still say where it went.
        console.error(retry)
        return {
          db: emptyLibrary(options),
          profile,
          file: ':memory:',
          problem: { kind, keptAs, unsaved: true }
        }
      }
    }
    return {
      db: emptyLibrary(options),
      profile,
      file: ':memory:',
      problem: { kind } as LibraryProblem
    }
  }
}
