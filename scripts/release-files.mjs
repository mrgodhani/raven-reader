// The installers and update metadata a release must carry. The release job runs this against
// the downloaded build artifacts and refuses to publish when any is missing or inconsistent.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseUpdateInfo } from './update-info.mjs'

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** One entry per installer: a label for the error message and a pattern for the file name. */
function expected(version) {
  const v = escape(version)
  const mac = (arch, ext) => new RegExp(`^raven-reader-${v}-${arch}\\.${ext}$`)
  // electron-builder names Linux architectures per format (x86_64, amd64, x64).
  const linux = (arch, ext) =>
    new RegExp(
      `^raven-reader[-_]${v}[-_]${arch === 'x64' ? '(x64|x86_64|amd64)' : 'arm64'}\\.${ext}$`
    )
  const entries = []
  for (const arch of ['arm64', 'x64']) {
    for (const ext of ['dmg', 'zip']) entries.push([`mac ${arch} ${ext}`, mac(arch, ext)])
  }
  for (const arch of ['x64', 'arm64']) {
    for (const ext of ['AppImage', 'deb', 'snap']) {
      entries.push([`linux ${arch} ${ext}`, linux(arch, ext)])
    }
  }
  return entries
}

/**
 * @param {string} version
 * @param {string[]} files file names (not paths) found in the downloaded artifacts
 * @param {{ skip?: string[] }} [options] labels of targets that are deliberately not built
 * @returns {string[]} labels of the installers that are missing
 */
export function missingFiles(version, files, { skip = [] } = {}) {
  return expected(version)
    .filter(([label]) => !skip.includes(label))
    .filter(([, pattern]) => !files.some((file) => pattern.test(file)))
    .map(([label]) => label)
}

/** The metadata electron-updater reads; latest-mac.yml is merged from both macOS legs first. */
export const UPDATE_INFO_FILES = ['latest-mac.yml', 'latest-linux.yml', 'latest-linux-arm64.yml']

const sha512Of = (path) => createHash('sha512').update(readFileSync(path)).digest('base64')

/**
 * Checks that each update metadata file exists, names this version, and lists only files that
 * are in the release with the hash electron-updater will verify.
 * @param {string} version
 * @param {string} dir the downloaded release files
 * @returns {string[]} one sentence per problem
 */
export function updateInfoProblems(version, dir) {
  const present = new Set(readdirSync(dir))
  const problems = []
  for (const name of UPDATE_INFO_FILES) {
    if (!present.has(name)) {
      problems.push(`${name} is missing`)
      continue
    }
    let info
    try {
      info = parseUpdateInfo(readFileSync(join(dir, name), 'utf8'))
    } catch (err) {
      problems.push(`${name} can’t be read: ${err instanceof Error ? err.message : err}`)
      continue
    }
    if (info.version !== version) problems.push(`${name} names version ${info.version}`)
    for (const file of info.files) {
      // Only a bare file name can be one of the release's assets.
      if (basename(file.url) !== file.url || !present.has(file.url)) {
        problems.push(`${name} lists ${file.url}, which is not in the release`)
      } else if (sha512Of(join(dir, file.url)) !== file.sha512) {
        problems.push(`${name} has the wrong sha512 for ${file.url}`)
      }
    }
  }
  return problems
}

function main() {
  const [version, dir, ...skip] = process.argv.slice(2)
  if (!version || !dir)
    throw new Error('usage: release-files.mjs <version> <dir> [skipped label...]')
  const missing = missingFiles(version, readdirSync(dir), { skip })
  if (missing.length) throw new Error(`missing installers: ${missing.join(', ')}`)
  const problems = updateInfoProblems(version, dir)
  if (problems.length) throw new Error(`update metadata: ${problems.join('; ')}`)
  console.log(
    `all ${expected(version).length - skip.length} installers and ${UPDATE_INFO_FILES.length} update files present`
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (err) {
    console.error(`release-files: ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
}
