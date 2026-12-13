// Test helper: the settings main starts from when nothing is saved. Not imported by app code.
import { MAIN_SLICES, type MainMirroredValues } from './slices'

export function defaultMainSettings(): MainMirroredValues {
  return {
    refresh: MAIN_SLICES.refresh.defaults(),
    proxy: MAIN_SLICES.proxy.defaults(),
    updates: MAIN_SLICES.updates.defaults(),
    ai: MAIN_SLICES.ai.defaults(),
    accounts: MAIN_SLICES.accounts.defaults()
  }
}
