// The Microsoft Store package's version, and the check that a built package carries it.
//
//   node scripts/appx-version.mjs 2.3.0                      → prints 2.3.0.0
//   node scripts/appx-version.mjs 2.3.0 AppxManifest.xml     → fails unless the manifest says 2.3.0.0
//
// An appx version is four numbers and the Store needs the last to be 0. It has no pre-release
// part: electron-builder would turn 2.3.0-beta.1 into 2.3.0.0, the stable version's number, so
// a pre-release is refused here and the Windows legs skip it (spec/SPEC-windows-store.md).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** @param {string} version package.json's version @returns {string} */
export function appxVersion(version) {
  if (/^\d+\.\d+\.\d+-/.test(version)) {
    throw new Error(`${version} is a pre-release, which the Store package can't express`)
  }
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`${JSON.stringify(version)} is not x.y.z`)
  return `${version}.0`
}

/** The Version attribute of the manifest's Identity element, or null. @param {string} xml */
export function manifestVersion(xml) {
  const identity = /<Identity\b[^>]*>/.exec(xml)?.[0]
  return identity ? (/\sVersion="([^"]*)"/.exec(identity)?.[1] ?? null) : null
}

function main() {
  const [version, manifest] = process.argv.slice(2)
  const expected = appxVersion(version ?? '')
  if (!manifest) {
    console.log(expected)
    return
  }
  const actual = manifestVersion(readFileSync(manifest, 'utf8'))
  if (actual !== expected) {
    throw new Error(`the package says version ${actual}, expected ${expected}`)
  }
  console.log(`package version ${actual}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (err) {
    console.error(`appx-version: ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
}
