// Both macOS build legs write latest-mac.yml, each listing only its own architecture. The
// release job renames them latest-mac-arm64.yml and latest-mac-x64.yml, and this script merges
// them into one latest-mac.yml. electron-updater then picks the zip for the Mac it runs on: an
// arm64 Mac takes the files whose name contains "arm64", an Intel Mac the others.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseUpdateInfo, stringifyUpdateInfo } from './update-info.mjs'

const isArm64 = (file) => file.url.includes('arm64')

/**
 * @param {ReturnType<typeof parseUpdateInfo>} arm64
 * @param {ReturnType<typeof parseUpdateInfo>} x64
 */
export function mergeMacUpdateInfo(arm64, x64) {
  if (arm64.version !== x64.version) {
    throw new Error(`the builds are different versions (${arm64.version}, ${x64.version})`)
  }
  if (arm64.files.length === 0 || !arm64.files.every(isArm64)) {
    throw new Error('latest-mac-arm64.yml must list only arm64 files')
  }
  if (x64.files.length === 0 || x64.files.some(isArm64)) {
    throw new Error('latest-mac-x64.yml must list no arm64 files')
  }
  const zip = x64.files.find((f) => f.url.endsWith('.zip'))
  if (!zip) throw new Error('latest-mac-x64.yml lists no zip')
  const dates = [arm64.releaseDate, x64.releaseDate].filter((d) => typeof d === 'string').sort()
  return {
    version: x64.version,
    files: [...x64.files, ...arm64.files],
    path: zip.url,
    sha512: zip.sha512,
    ...(dates.length ? { releaseDate: dates[dates.length - 1] } : {})
  }
}

/** Merges the two files in `dir` into latest-mac.yml and removes them; changes nothing on error. */
export function mergeMacUpdateFiles(dir) {
  const target = join(dir, 'latest-mac.yml')
  if (existsSync(target)) throw new Error('latest-mac.yml is already there; not overwriting it')
  const read = (name) => {
    const path = join(dir, name)
    if (!existsSync(path)) throw new Error(`${name} is missing`)
    return parseUpdateInfo(readFileSync(path, 'utf8'))
  }
  const merged = mergeMacUpdateInfo(read('latest-mac-arm64.yml'), read('latest-mac-x64.yml'))
  writeFileSync(target, stringifyUpdateInfo(merged))
  rmSync(join(dir, 'latest-mac-arm64.yml'))
  rmSync(join(dir, 'latest-mac-x64.yml'))
  return merged
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [dir] = process.argv.slice(2)
    if (!dir) throw new Error('usage: merge-mac-update-info.mjs <dir>')
    const merged = mergeMacUpdateFiles(dir)
    console.log(`latest-mac.yml: ${merged.version}, ${merged.files.length} files`)
  } catch (err) {
    console.error(`merge-mac-update-info: ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
}
