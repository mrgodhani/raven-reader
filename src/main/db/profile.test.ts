// @vitest-environment node
import { existsSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { createSampleLibrary } from '../../shared/sample'
import { closeDb, openDb, type Db } from './index'
import { chooseProfile, openProfile, PROFILE_FILES } from './profile'

const dirs: string[] = []
const dbs: Db[] = []
afterEach(() => {
  for (const db of dbs.splice(0)) if (db.$client.open) closeDb(db)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tempDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'raven-profile-'))
  dirs.push(d)
  return d
}
const open = (dir: string, profile: 'real' | 'sample'): Db => {
  const opened = openProfile(dir, profile, { migrationsFolder: 'drizzle' })
  dbs.push(opened.db)
  return opened.db
}
const count = (db: Db, table: string): number =>
  (db.$client.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n

describe('chooseProfile', () => {
  it('uses the sample profile only in a development build that asks for it', () => {
    expect(chooseProfile({ dev: true, env: { RAVEN_PROFILE: 'sample' } })).toBe('sample')
    expect(chooseProfile({ dev: true, env: {} })).toBe('real')
    expect(chooseProfile({ dev: true, env: { RAVEN_PROFILE: 'other' } })).toBe('real')
    expect(chooseProfile({ dev: false, env: { RAVEN_PROFILE: 'sample' } })).toBe('real')
  })
})

describe('openProfile', () => {
  it('opens a fresh real profile empty, and never seeds it', () => {
    const dir = tempDir()
    const db = open(dir, 'real')
    expect(existsSync(join(dir, PROFILE_FILES.real))).toBe(true)
    expect(count(db, 'folders')).toBe(0)
    expect(count(db, 'feeds')).toBe(0)
    expect(count(db, 'articles')).toBe(0)
  })

  it('creates the data folder when it is missing', () => {
    const dir = join(tempDir(), 'nested', 'raven')
    open(dir, 'real')
    expect(existsSync(join(dir, PROFILE_FILES.real))).toBe(true)
  })

  it('seeds the sample profile once from the sample library', () => {
    const dir = tempDir()
    const sample = createSampleLibrary(new Date('2026-11-29T12:00:00.000Z'))
    const first = open(dir, 'sample')
    expect(count(first, 'feeds')).toBe(sample.feeds.length)
    expect(count(first, 'articles')).toBe(sample.articles.length)
    expect(count(first, 'folders')).toBe(sample.folders.length)
    first.$client.prepare('update articles set is_read = 1 where id = ?').run(sample.articles[0].id)
    closeDb(first)

    // A second launch keeps what was there: nothing is seeded again or reset.
    const second = open(dir, 'sample')
    expect(count(second, 'articles')).toBe(sample.articles.length)
    expect(
      second.$client.prepare('select is_read from articles where id = ?').get(sample.articles[0].id)
    ).toEqual({ is_read: 1 })
  })

  it('does not seed again after the sample library was emptied', () => {
    const dir = tempDir()
    const first = open(dir, 'sample')
    first.$client.exec('delete from feeds')
    closeDb(first)
    expect(count(open(dir, 'sample'), 'feeds')).toBe(0)
  })

  it('keeps the two profiles in separate files that never touch each other', () => {
    const dir = tempDir()
    const real = open(dir, 'real')
    expect(existsSync(join(dir, PROFILE_FILES.sample))).toBe(false)
    real.$client.exec(`insert into folders (id, name) values ('mine', 'My folder')`)
    closeDb(real)

    const sample = open(dir, 'sample')
    expect(
      sample.$client.prepare("select count(*) as n from folders where id = 'mine'").get()
    ).toEqual({ n: 0 })
    closeDb(sample)

    const again = open(dir, 'real')
    expect(count(again, 'folders')).toBe(1)
    expect(count(again, 'feeds')).toBe(0)
  })

  it('refuses a file that belongs to the other profile, even if it was renamed', () => {
    const dir = tempDir()
    const sample = openDb(join(dir, PROFILE_FILES.real), { migrationsFolder: 'drizzle' })
    sample.$client.exec(`insert into meta (key, value) values ('profile', 'sample')`)
    closeDb(sample)
    expect(() => openProfile(dir, 'real', { migrationsFolder: 'drizzle' })).toThrow(/sample/)
  })
})
