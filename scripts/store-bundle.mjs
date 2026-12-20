// Checks the Microsoft Store bundle the Release run builds from the two Windows packages.
//
//   node scripts/store-bundle.mjs 2.4.0 AppxBundleManifest.xml
//
// The manifest is AppxMetadata/AppxBundleManifest.xml from inside the .msixbundle. It fails
// unless the bundle and each of its application packages carry the release's version (x.y.z.0)
// and the packages are exactly the arm64 and x64 ones Raven builds (spec/SPEC-windows-store.md).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appxVersion, manifestVersion } from './appx-version.mjs'

const ARCHITECTURES = ['arm64', 'x64']

/** @param {string} tag @param {string} name @returns {string | null} */
const attribute = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null

/** @param {string[]} items */
const list = (items) =>
  items.length === 0
    ? 'none'
    : items.length === 1
      ? items[0]
      : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`

/**
 * What is wrong with a bundle manifest for this release, as sentences; empty when it is right.
 * @param {string} xml the bundle manifest @param {string} version package.json's version
 * @returns {string[]}
 */
export function bundleProblems(xml, version) {
  const expected = appxVersion(version)
  const problems = []

  const bundle = manifestVersion(xml)
  if (bundle !== expected) problems.push(`the bundle says version ${bundle}, expected ${expected}`)

  // Resource packages (Type="resource") have no architecture; only application packages run.
  const packages = (xml.match(/<Package\b[^>]*>/g) ?? []).filter(
    (tag) => attribute(tag, 'Type') === 'application'
  )
  const arches = packages.map((tag) => attribute(tag, 'Architecture') ?? 'none').sort()
  if (arches.join(' ') !== ARCHITECTURES.join(' ')) {
    problems.push(
      `the bundle has the architectures ${list(arches)}, expected ${list(ARCHITECTURES)}`
    )
  }
  for (const tag of packages) {
    const v = attribute(tag, 'Version')
    if (v !== expected) {
      problems.push(
        `the ${attribute(tag, 'Architecture')} package says version ${v}, expected ${expected}`
      )
    }
  }
  return problems
}

function main() {
  const [version, manifest] = process.argv.slice(2)
  if (!version || !manifest) throw new Error('usage: store-bundle.mjs <version> <manifest>')
  const problems = bundleProblems(readFileSync(manifest, 'utf8'), version)
  if (problems.length > 0) throw new Error(problems.join('; '))
  console.log(`bundle ${appxVersion(version)}: ${list(ARCHITECTURES)}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (err) {
    console.error(`store-bundle: ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
}
