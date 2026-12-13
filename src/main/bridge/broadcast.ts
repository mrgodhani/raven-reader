// Sends a declared push event to the windows main chooses (spec/SPEC-bridge-capabilities, row 9).
// No Electron import. The caller supplies the targets, read again at every send, so `index.ts`
// passes its main windows and the hidden refresh-worker window is never among them.
//
// Destroyed windows are not filtered here: today's loops don't check either, because a main
// window leaves the set on its `closed` event. Keeping that rule in one place (the caller's set)
// means this module changes nothing about who is sent to.
import {
  channelOf,
  type Capability,
  type EventKeys,
  type PayloadOf
} from '../../shared/bridge/declare'

/** Anything with a `webContents` that can send, such as a BrowserWindow. */
export interface WebContentsOwner {
  readonly webContents: { send(channel: string, payload: unknown): void }
}

export type Emit = <C extends Capability, K extends EventKeys<C>>(
  cap: C,
  member: K,
  payload: PayloadOf<C['members'][K]>
) => void

export function broadcaster(targets: () => Iterable<WebContentsOwner>): Emit {
  return (cap, member, payload) => {
    const channel = channelOf(cap, member)
    for (const target of targets()) target.webContents.send(channel, payload)
  }
}
