// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '..')
const requireFrom = (pkg: string): NodeJS.Require =>
  createRequire(resolve(root, 'node_modules', pkg, 'package.json'))
const semver = createRequire(__filename)('semver')

// package.json overrides lift these past their advisories, beyond the ranges the tools ask for.
describe('audit overrides', () => {
  // GHSA-rfgr-cjwv-66j6
  it.each(['app-builder-lib', 'electron-updater'])('gives %s a patched semver', (pkg) => {
    const { version } = requireFrom(pkg)('semver/package.json')
    expect(semver.gt(version, '7.8.5'), version).toBe(true)
  })

  // GHSA-rwwr-mcmf-whxp. The patched plist is ESM only and these tools are CommonJS, so this
  // also fails on a Node version that can't require() it, before a macOS release does.
  it.each(['app-builder-lib', '@electron/osx-sign', '@electron/universal'])(
    'gives %s a plist it can require, build and parse with',
    (pkg) => {
      const require = requireFrom(pkg)
      // plist doesn't export its package.json, so read it next to the resolved dist/index.js.
      const manifest = resolve(dirname(require.resolve('plist')), '../package.json')
      const { version } = JSON.parse(readFileSync(manifest, 'utf8'))
      expect(semver.gte(version, '5.0.1'), version).toBe(true)

      const plist = require('plist')
      const info = { CFBundleName: 'Raven Reader', LSUIElement: false, langs: ['en', 'ar'] }
      expect(plist.parse(plist.build(info))).toEqual(info)
    }
  )
})
