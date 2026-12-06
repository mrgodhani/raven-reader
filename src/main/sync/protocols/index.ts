// The registry of wire protocols (SPEC-service-sync, "Registry"): one adapter factory per
// `ProtocolId`. A service descriptor in `src/shared/sync/services.ts` names its protocol; the sync
// service builds the adapter from here. This is the only list of adapters.
import type { ProtocolId } from '../../../shared/sync/types'
import { createFeedbinProvider } from './feedbin/adapter'
import { createGreaderProvider } from './greader/adapter'
import { createMinifluxProvider } from './miniflux/adapter'
import type { SyncProvider } from './types'

export const PROTOCOLS: Readonly<Record<ProtocolId, () => SyncProvider>> = Object.freeze({
  feedbin: createFeedbinProvider,
  miniflux: () => createMinifluxProvider(),
  greader: () => createGreaderProvider()
})
