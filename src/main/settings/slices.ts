// The settings main keeps a copy of: the slices shared with the renderer plus the sync accounts,
// which only main cleans. Kept under src/main so the renderer never imports the account rules.
import {
  MIRRORED_SLICES,
  type MirroredKey,
  type MirroredSlice,
  type MirroredValues
} from '../../shared/settingsMirror'
import { accountsSlice } from '../../shared/sync/accountRefs'
import type { SyncAccountRef } from '../../shared/sync/types'

/** Every key main mirrors: the shared ones and the accounts. */
export type MainMirroredKey = MirroredKey | 'accounts'

/** The value each key main mirrors holds. */
export type MainMirroredValues = MirroredValues & { accounts: SyncAccountRef[] }

/** Every slice main mirrors by key, each typed to its own value. */
export const MAIN_SLICES: {
  [K in MainMirroredKey]: MirroredSlice<MainMirroredValues[K], K>
} = {
  ...MIRRORED_SLICES,
  accounts: accountsSlice
}
