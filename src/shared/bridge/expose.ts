// Builds the renderer's half of the bridge from the declarations: one function per declared
// member and nothing else, so the renderer has no generic way to name a channel (spec row 1).
// No Electron import: the preload hands in `ipcRenderer`, and this file is bundled into it.
import { channelOf, type ApiOf, type Capability } from './declare'

type IpcListener = (event: unknown, ...args: unknown[]) => void

/** The part of Electron's `ipcRenderer` the bridge uses. */
export interface RendererIpcLike {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, listener: IpcListener): unknown
  removeListener(channel: string, listener: IpcListener): unknown
}

/** A record of capabilities, each filed under its own name (`{ update, refresh }`). */
export type Capabilities<R> = { [K in keyof R]: Capability<K & string> }

/** The renderer's view of a record of capabilities, keyed as the record is. */
export type ApiOfAll<R extends Capabilities<R>> = { -readonly [K in keyof R]: ApiOf<R[K]> }

/**
 * A call becomes `invoke` on its channel with the caller's arguments as they are; an event
 * becomes a subscription that passes on the payload only (never the ipc event, which would hand
 * the page `sender`) and returns a remover for that one subscription.
 */
export function exposeBridge<R extends Capabilities<R>>(
  ipc: RendererIpcLike,
  caps: R
): ApiOfAll<R> {
  const api: Record<string, Record<string, unknown>> = {}
  for (const [key, cap] of Object.entries<Capability>(caps)) {
    // The key is the property the renderer reads, the name is the channel prefix: they must agree.
    if (key !== cap.name) throw new Error(`Bridge key ${key} holds capability ${cap.name}`)
    const members: Record<string, unknown> = {}
    for (const [member, decl] of Object.entries(cap.members)) {
      const channel = channelOf(cap, member)
      members[member] =
        decl.kind === 'call'
          ? (...args: unknown[]) => ipc.invoke(channel, ...args)
          : (listener: (payload: unknown) => void) => {
              const handler: IpcListener = (_event, payload) => listener(payload)
              ipc.on(channel, handler)
              return () => {
                ipc.removeListener(channel, handler)
              }
            }
    }
    api[key] = members
  }
  // Built member by member from the declarations above, so it has the shape ApiOfAll names.
  return api as ApiOfAll<R>
}
