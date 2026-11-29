// Which library file the app opens. A real profile is raven.db and always starts empty. The
// sample profile is raven-sample.db, seeded once from the sample library, and exists only for
// development builds started with RAVEN_PROFILE=sample (`npm run dev:sample`), so a UX scenario
// can be tried without touching real data. The two never share a file.
import { mkdirSync } from 'fs'
import { join } from 'path'
import { eq } from 'drizzle-orm'
import { createSampleLibrary } from '../../shared/sample'
import { closeDb, openDb, type Db, type OpenDbOptions } from './index'
import { meta } from './schema'
import { insertLibrary } from './seed'

export type ProfileName = 'real' | 'sample'

export const PROFILE_FILES: Record<ProfileName, string> = {
  real: 'raven.db',
  sample: 'raven-sample.db'
}

export function chooseProfile(input: {
  dev: boolean
  env: Record<string, string | undefined>
}): ProfileName {
  return input.dev && input.env['RAVEN_PROFILE'] === 'sample' ? 'sample' : 'real'
}

/** A file that records itself as the other profile's. */
export class ProfileMismatchError extends Error {}

export interface OpenedProfile {
  db: Db
  profile: ProfileName
  file: string
}

const readMeta = (db: Pick<Db, 'select'>, key: string): string | undefined =>
  db.select().from(meta).where(eq(meta.key, key)).get()?.value

/**
 * Opens the profile's file inside `dir`, creating the folder and file if needed. Each file records
 * which profile it belongs to, and a file that says otherwise is refused (not opened further),
 * so a copied or renamed file can't mix real and sample data.
 */
export function openProfile(
  dir: string,
  profile: ProfileName,
  options: OpenDbOptions = {}
): OpenedProfile {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, PROFILE_FILES[profile])
  const db = openDb(file, options)
  try {
    const owner = readMeta(db, 'profile')
    if (owner && owner !== profile) {
      throw new ProfileMismatchError(
        `${file} belongs to the ${owner} profile, not the ${profile} profile`
      )
    }
    db.transaction((tx) => {
      if (!owner) tx.insert(meta).values({ key: 'profile', value: profile }).run()
      if (profile === 'sample' && !readMeta(tx, 'sample_seeded')) {
        insertLibrary(tx, createSampleLibrary())
        tx.insert(meta).values({ key: 'sample_seeded', value: new Date().toISOString() }).run()
      }
    })
  } catch (error) {
    closeDb(db)
    throw error
  }
  return { db, profile, file }
}
