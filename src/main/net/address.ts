// The one private-address rule for outgoing connections: which addresses are the reader's own
// machine or network, and the connect-time DNS lookup that refuses them. Every client imports
// it from here, so a new private range is a change in one place (src/shared/url.ts holds the
// ranges themselves, shared with the renderer's name checks).
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { isPrivateHost } from '../../shared/url'

/** The error code a refused local-network address carries, found in a failure's cause chain. */
export const RAVEN_PRIVATE = 'RAVEN_PRIVATE'

/** Whether a resolved or literal IP address (bracketed or not) is private, loopback or local. */
export function isPrivateAddress(ip: string): boolean {
  return isPrivateHost(ip)
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: string | LookupAddress[],
  family?: number
) => void
export type Resolver = (
  hostname: string,
  options: { all: true },
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void
) => void

/**
 * A DNS lookup for outgoing connections that refuses private and loopback addresses, except for
 * the one host the reader typed (allowedHost). It runs at connect time, so a name can't pass a
 * check and then resolve elsewhere. Node never calls it for a literal IP address.
 */
export function guardedLookup(
  allowedHost: string | null,
  resolve: Resolver = dnsLookup as unknown as Resolver
): (hostname: string, options: { all?: boolean }, callback: LookupCallback) => void {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true }, (err, addresses) => {
      if (err) return callback(err)
      if (hostname !== allowedHost && addresses.some((a) => isPrivateAddress(a.address))) {
        const refused: NodeJS.ErrnoException = new Error('Refused a local-network address')
        refused.code = RAVEN_PRIVATE
        return callback(refused)
      }
      if (options.all) return callback(null, addresses)
      const [first] = addresses
      return callback(null, first.address, first.family)
    })
  }
}
