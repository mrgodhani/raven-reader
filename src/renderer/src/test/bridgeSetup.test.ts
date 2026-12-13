import { describe, expect, it } from 'vitest'
import { activeOverrides, setBridge } from '@/lib/bridge/port'

// These two run in order: the first leaves a swap in place on purpose, and the second proves the
// global setup (bridgeSetup.ts) cleared it before the next test.
describe('a bridge swap a test forgot to restore', () => {
  it('is left in place by its test', () => {
    setBridge({ proxy: { setPrefs: async () => undefined } })
    expect(activeOverrides()).toEqual(['proxy'])
  })

  it('is gone by the next test', () => {
    expect(activeOverrides()).toEqual([])
  })
})
