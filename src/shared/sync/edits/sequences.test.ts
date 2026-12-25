// The real rules, played with by a random reader on each simulated service.
import { describe, expect, it } from 'vitest'
import * as settle from './settle'
import { firstFailure, runSequence, sequenceFrom, type QueueUnderTest } from './testing/reader'
import type { ServiceSetup } from './testing/services'
import * as view from './view'
import * as wishes from './wishes'

const queue: QueueUnderTest = { ...view, ...wishes, ...settle }
/** A longer run by hand: RAVEN_SEQUENCES=100000 npx vitest run <this file>. */
const COUNT = Number(process.env.RAVEN_SEQUENCES ?? 1500)
const FROM = Number(process.env.RAVEN_SEQUENCES_FROM ?? 1)

const SERVICES: Array<[string, ServiceSetup]> = [
  ['Feedbin', { service: 'feedbin' }],
  ['Miniflux', { service: 'miniflux' }],
  ['FreshRSS', { service: 'freshrss' }],
  ['an old FreshRSS', { service: 'freshrss', version: 'old' }],
  ['an old, translated FreshRSS', { service: 'freshrss', version: 'old-translated' }]
]

describe('random sequences', () => {
  it.each(SERVICES)('hold on %s', { timeout: 600_000 }, (_, setup) => {
    expect(firstFailure(queue, setup, COUNT, FROM)).toBeNull()
  })

  it('do something, and meet refusals', () => {
    const runs = Array.from({ length: 200 }, (_, i) =>
      runSequence(queue, { service: 'miniflux' }, sequenceFrom(i + 1))
    )
    expect(runs.filter((r) => r.acted > 2).length).toBeGreaterThan(100)
    expect(runs.filter((r) => r.refused > 0).length).toBeGreaterThan(20)
  })
})
