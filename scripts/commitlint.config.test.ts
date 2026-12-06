// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import lint from '@commitlint/lint'
import load from '@commitlint/load'
// @ts-expect-error plain ESM config with no type declarations
import config from '../commitlint.config.mjs'

async function check(message: string) {
  const loaded = await load(config)
  return lint(message, loaded.rules, { parserOpts: loaded.parserPreset?.parserOpts })
}

const valid = [
  'feat(sync): add FreshRSS account type',
  'fix(db): keep etag on 304',
  'chore(deps): bump undici',
  'feat(ai)!: drop OpenRouter v1 models',
  'chore(release): 2.1.0',
  'docs: explain the release steps',
  'revert: undo the proxy change',
  'style(ui): align the sidebar foot',
  'perf(db): page by keyset',
  'refactor(reader): split the article view',
  'test(sync): cover the outbox',
  'build: bump electron-builder',
  'ci: cache the electron download',
  'fix(sync): handle 429\n\nRespect retry-after on automatic syncs.',
  'feat(ui): add a chip\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
  'feat(api)!: rename a method\n\nBREAKING CHANGE: the old name is gone.'
]

const invalid: Record<string, string> = {
  Fixes: 'no type',
  'Package update': 'no type',
  'Feat: Add x.': 'capital type, capital subject, full stop',
  'fix : spacing': 'space before the colon',
  'update stuff': 'no type',
  'wip: tidy up': 'unknown type',
  'fix(DB): keep etag': 'scope not kebab-case',
  'fix(sync):': 'empty subject',
  'fix(sync): Handle 429': 'sentence-case subject',
  'fix(sync): handle 429.': 'trailing full stop',
  'Bump undici from 6.0.0 to 6.1.0': 'default Dependabot title',
  [`feat: ${'a'.repeat(100)}`]: 'header over 100 characters',
  'fix(sync): handle 429\nBody with no blank line': 'no blank line before body'
}

describe('commitlint config', () => {
  it.each(valid)('accepts %j', async (message) => {
    const result = await check(message)
    expect(result.errors.map((e) => e.message)).toEqual([])
    expect(result.valid).toBe(true)
  })

  it.each(Object.entries(invalid))('rejects %j (%s)', async (message) => {
    const result = await check(message)
    expect(result.valid).toBe(false)
  })

  it('keeps every rule an error', async () => {
    const loaded = await load(config)
    const levels = Object.values(loaded.rules).map((r) => (r as unknown[])[0])
    expect(levels.filter((level) => level === 1)).toEqual([])
  })
})

describe('PR-title workflow', () => {
  it('uses the same types as the commit rules', async () => {
    const loaded = await load(config)
    const [, , types] = loaded.rules['type-enum'] as [number, string, string[]]
    type Step = { uses?: string; with?: { types?: string } }
    const workflow = parse(readFileSync('.github/workflows/pr-title.yml', 'utf8')) as {
      jobs: Record<string, { steps: Step[] }>
    }
    const steps = Object.values(workflow.jobs).flatMap((job) => job.steps)
    const step = steps.find((s) => String(s.uses).startsWith('amannn/action-semantic-pull-request'))
    expect(step).toBeDefined()
    const actionTypes = String(step?.with?.types)
      .split('\n')
      .map((t) => t.trim())
      .filter(Boolean)
    expect(actionTypes.sort()).toEqual([...types].sort())
  })
})
