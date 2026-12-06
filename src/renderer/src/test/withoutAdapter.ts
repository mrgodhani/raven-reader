// Tests of the "no adapter yet" states need a service with no protocol. Every real service may
// get one, so a test names the service it stands in and mocks the descriptors with this:
//
//   vi.mock('@shared/sync/services', async (importOriginal) =>
//     (await import('@/test/withoutAdapter')).withoutAdapter(await importOriginal(), 'miniflux')
//   )
import type * as Services from '@shared/sync/services'
import type { SyncService } from '@shared/types'

type ServicesModule = typeof Services

export function withoutAdapter(actual: ServicesModule, ...ids: SyncService[]): ServicesModule {
  const SERVICES = { ...actual.SERVICES }
  for (const id of ids) SERVICES[id] = { ...SERVICES[id], protocol: null }
  return {
    ...actual,
    SERVICES,
    serviceOf: (id: SyncService) => SERVICES[id],
    isSyncable: (id: SyncService) => SERVICES[id].protocol !== null
  }
}
