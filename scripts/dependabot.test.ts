// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import lint from '@commitlint/lint'
import load from '@commitlint/load'
// @ts-expect-error plain ESM config with no type declarations
import config from '../commitlint.config.mjs'

type Update = {
  'package-ecosystem': string
  directory: string
  'commit-message'?: { prefix?: string; include?: string }
  groups?: Record<string, unknown>
}

const { updates } = parse(readFileSync('.github/dependabot.yml', 'utf8')) as { updates: Update[] }

describe('dependabot config', () => {
  it('watches the npm packages and the workflow actions', () => {
    expect(updates.map((u) => [u['package-ecosystem'], u.directory])).toEqual([
      ['npm', '/'],
      ['github-actions', '/']
    ])
    expect(existsSync('package-lock.json')).toBe(true)
    expect(existsSync('.github/workflows')).toBe(true)
  })

  // The PR title becomes the squash commit, and pr-title.yml refuses Dependabot's default "Bump …".
  it.each(updates)('titles $package-ecosystem PRs as conventional commits', async (update) => {
    const message = update['commit-message']
    expect(message?.include).toBe('scope')
    const loaded = await load(config)
    const subjects = [
      'bump undici from 8.14.0 to 8.14.1',
      ...Object.keys(update.groups ?? {}).map(
        (group) => `bump the ${group} group across 1 directory with 12 updates`
      )
    ]
    for (const subject of subjects) {
      const result = await lint(`${message?.prefix}(deps-dev): ${subject}`, loaded.rules)
      expect(result.errors.map((e) => e.message)).toEqual([])
    }
  })
})
