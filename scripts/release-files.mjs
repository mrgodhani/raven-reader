// The installers a release must carry. The release job runs this against the
// downloaded build artifacts and refuses to publish when any is missing.
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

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

function main() {
  const [version, dir, ...skip] = process.argv.slice(2)
  if (!version || !dir)
    throw new Error('usage: release-files.mjs <version> <dir> [skipped label...]')
  const missing = missingFiles(version, readdirSync(dir), { skip })
  if (missing.length) throw new Error(`missing installers: ${missing.join(', ')}`)
  console.log(`all ${expected(version).length - skip.length} installers present`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (err) {
    console.error(`release-files: ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
}
