// @vitest-environment node
import Database from 'better-sqlite3'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDb, type Db, type OpenDbOptions } from './index'
import { openProfile, PROFILE_FILES, type OpenedProfile } from './profile'
import { keepAside, openProfileSafely } from './recovery'

const dirs: string[] = []
const dbs: Db[] = []
afterEach(() => {
  for (const db of dbs.splice(0)) if (db.$client.open) closeDb(db)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tempDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'raven-recovery-'))
  dirs.push(d)
  return d
}
const options = { migrationsFolder: 'drizzle', busyTimeoutMs: 50 }
const safely = (dir: string, profile: 'real' | 'sample' = 'real') => {
  const opened = openProfileSafely(dir, profile, options)
  dbs.push(opened.db)
  return opened
}
const count = (db: Db, table: string): number =>
  (db.$client.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n

describe('keeping a damaged file aside', () => {
  it('puts everything back if it can’t move all of it', () => {
    const dir = tempDir()
    const file = join(dir, PROFILE_FILES.real)
    writeFileSync(file, 'damaged '.repeat(300))
    writeFileSync(`${file}-wal`, 'log')
    writeFileSync(`${file}-shm`, 'index')
    // The write-ahead file moves first; a folder in the way of the next one makes that rename fail.
    const stamp = new Date('2026-01-01T00:00:00.000Z')
    const target = `${file}.corrupt-${stamp.toISOString().replace(/[:.]/g, '-')}`
    mkdirSync(`${target}-shm`)
    writeFileSync(join(`${target}-shm`, 'x'), 'x')

    expect(() => keepAside(file, stamp)).toThrow()

    expect(readFileSync(file, 'utf8')).toBe('damaged '.repeat(300))
    expect(readFileSync(`${file}-wal`, 'utf8')).toBe('log')
    expect(readFileSync(`${file}-shm`, 'utf8')).toBe('index')
    expect(existsSync(`${target}-wal`)).toBe(false)
    expect(existsSync(target)).toBe(false)
  })

  it('still reports where the file went when a new library can’t be started', () => {
    const dir = tempDir()
    writeFileSync(join(dir, PROFILE_FILES.real), 'damaged '.repeat(300))
    // The first open finds the damage; starting a new file then fails too (a full disk, say).
    const failing = (d: string, p: 'real' | 'sample', o?: OpenDbOptions): OpenedProfile => {
      if (!existsSync(join(d, PROFILE_FILES.real))) throw new Error('disk full')
      return openProfile(d, p, o)
    }
    const opened = openProfileSafely(dir, 'real', options, undefined, failing)
    dbs.push(opened.db)
    expect(opened.problem).toMatchObject({ kind: 'corrupt', unsaved: true })
    expect(opened.file).toBe(':memory:')
  })
})

describe('openProfileSafely', () => {
  it('opens a healthy library with no problem', () => {
    const dir = tempDir()
    const first = openProfile(dir, 'real', options)
    first.db.$client.exec("insert into folders (id, name) values ('keep', 'Keep')")
    closeDb(first.db)
    const opened = safely(dir)
    expect(opened.problem).toBeNull()
    expect(count(opened.db, 'folders')).toBe(1)
  })

  it('keeps a corrupt file aside, starts a fresh library and says so', () => {
    const dir = tempDir()
    const garbage = 'definitely not a SQLite database '.repeat(200)
    writeFileSync(join(dir, PROFILE_FILES.real), garbage)
    // Leftover write-ahead files must not be picked up by the new library.
    writeFileSync(join(dir, `${PROFILE_FILES.real}-wal`), 'stale log')
    writeFileSync(join(dir, `${PROFILE_FILES.real}-shm`), 'stale index')

    const opened = safely(dir)

    expect(opened.problem?.kind).toBe('corrupt')
    const keptAs = opened.problem?.kind === 'corrupt' ? opened.problem.keptAs : ''
    // The damaged file is kept, byte for byte, next to the new one.
    expect(keptAs).toContain('raven.db.corrupt-')
    expect(readFileSync(keptAs, 'utf8')).toBe(garbage)
    // The new library is real, empty and saved to the usual file.
    expect(count(opened.db, 'feeds')).toBe(0)
    expect(opened.file).toBe(join(dir, PROFILE_FILES.real))
    expect(readFileSync(opened.file).subarray(0, 15).toString()).toBe('SQLite format 3')
  })

  it('never overwrites an earlier kept file', () => {
    const dir = tempDir()
    for (const text of ['first damaged file', 'second damaged file']) {
      writeFileSync(join(dir, PROFILE_FILES.real), text.repeat(300))
      const opened = openProfileSafely(dir, 'real', options)
      closeDb(opened.db)
    }
    const kept = readdirSync(dir).filter(
      (f) => f.includes('.corrupt-') && !f.endsWith('-wal') && !f.endsWith('-shm')
    )
    expect(kept).toHaveLength(2)
    expect(kept.map((f) => readFileSync(join(dir, f), 'utf8').slice(0, 6)).sort()).toEqual([
      'first ',
      'second'
    ])
  })

  it('leaves a locked library alone and runs on an empty one that isn’t saved', () => {
    const dir = tempDir()
    const file = join(dir, PROFILE_FILES.real)
    // Another process holding the write lock before the library was ever set up.
    const holder = new Database(file)
    holder.pragma('journal_mode = WAL')
    holder.exec('begin immediate')

    const opened = safely(dir)

    expect(opened.problem).toEqual({ kind: 'locked' })
    expect(opened.file).toBe(':memory:')
    expect(count(opened.db, 'feeds')).toBe(0)
    holder.exec('rollback')
    holder.close()
    expect(existsSync(file)).toBe(true)
    expect(readdirSync(dir).filter((f) => f.includes('corrupt'))).toEqual([])
  })

  it('runs on an empty library when the data folder can’t be created', () => {
    const dir = tempDir()
    const blocker = join(dir, 'raven')
    writeFileSync(blocker, 'a file where the folder should be')
    const opened = safely(join(blocker, 'data'))
    expect(opened.problem).toEqual({ kind: 'unavailable' })
    expect(opened.file).toBe(':memory:')
    expect(readFileSync(blocker, 'utf8')).toBe('a file where the folder should be')
  })

  it('refuses a file from the other profile without touching it', () => {
    const dir = tempDir()
    const file = join(dir, PROFILE_FILES.real)
    // A complete sample library that ended up under the real profile's name.
    const sample = openProfile(dir, 'sample', options)
    closeDb(sample.db)
    renameSync(join(dir, PROFILE_FILES.sample), file)
    const before = readFileSync(file)

    const opened = safely(dir)

    expect(opened.problem).toEqual({ kind: 'wrong-profile' })
    expect(opened.file).toBe(':memory:')
    expect(readFileSync(file).equals(before)).toBe(true)
  })
})

describe('when even an empty library can’t be started', () => {
  it('throws, so the app can say so instead of failing silently', () => {
    const dir = tempDir()
    expect(() =>
      openProfileSafely(dir, 'real', { ...options, migrationsFolder: join(dir, 'missing') })
    ).toThrow()
  })
})
