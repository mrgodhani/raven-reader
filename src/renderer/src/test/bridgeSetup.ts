// Run before every test file (vitest.config.ts `setupFiles`). A preview or test swaps a bridge
// capability with `setBridge`; clearing every swap after each test means one a test forgot to
// restore can't answer for the next test in the same file.
import { afterEach } from 'vitest'
import { resetBridge } from '@/lib/bridge/port'

afterEach(() => {
  resetBridge()
})
