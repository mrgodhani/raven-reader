// Decides whether a merge to master should cut a release, and which tag the
// release notes start from. The logic is pure (`releaseInfo`); the command-line
// entry at the bottom reads package.json and the remote's tags and writes the
// result to $GITHUB_OUTPUT for the workflow.
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/

/** Parses `major.minor.patch[-pre.release]`, or returns null. */
function parse(version) {
  const m = SEMVER.exec(version)
  if (!m) return null
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] }
}

/** Orders two parsed versions by semver precedence (negative: a is lower). */
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] - b.core[i]
  // A version with no pre-release outranks the same version with one.
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i]
    const y = b.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xNum = /^\d+$/.test(x)
    const yNum = /^\d+$/.test(y)
    if (xNum && yNum) return Number(x) - Number(y)
    if (xNum) return -1
    if (yNum) return 1
    return x < y ? -1 : 1
  }
  return 0
}

/**
 * @param {string} version the version in package.json
 * @param {string[]} existingTags every tag on the remote
 */
export function releaseInfo(version, existingTags) {
  const current = parse(version)
  if (!current) throw new Error(`package.json version "${version}" is not semver`)
  const tag = `v${version}`

  // Release notes start from the newest earlier v2 tag. v1 tags are ignored on purpose,
  // so the first v2 release does not list the whole v1 history.
  let previous = null
  for (const t of existingTags) {
    if (!t.startsWith('v')) continue
    const parsed = parse(t.slice(1))
    if (!parsed || parsed.core[0] < 2 || compare(parsed, current) >= 0) continue
    if (!previous || compare(parsed, previous.parsed) > 0) previous = { tag: t, parsed }
  }

  return {
    version,
    tag,
    shouldRelease: !existingTags.includes(tag),
    prerelease: current.pre.length > 0,
    previousTag: previous ? previous.tag : null
  }
}

function remoteTags() {
  const out = execFileSync('git', ['ls-remote', '--tags', '--refs', 'origin'], { encoding: 'utf8' })
  return out
    .split('\n')
    .map((line) => line.split('refs/tags/')[1])
    .filter(Boolean)
}

function main() {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  const info = releaseInfo(version, remoteTags())
  const lines = [
    `version=${info.version}`,
    `tag=${info.tag}`,
    `should_release=${info.shouldRelease}`,
    `prerelease=${info.prerelease}`,
    `previous_tag=${info.previousTag ?? ''}`
  ]
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n')
  console.log(lines.join('\n'))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (err) {
    console.error(`release-version: ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
}
