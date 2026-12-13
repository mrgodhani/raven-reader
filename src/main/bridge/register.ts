// Registers a capability's handlers on its declared channels (spec/SPEC-bridge-capabilities).
// No Electron import: it takes anything with ipcMain's `handle`, so it is tested in plain Node.
//
// Nothing is added between Electron and the handler: no try/catch, no logging, no wrapping of a
// thrown error. A handler's own message reaches the caller as it does today (`saveErrors.ts`
// matches `Document too large`), and no argument can end up in an error or log made here.
//
// The sender. A few calls (opening and saving OPML, the share menu) need the window that made
// them, which only the ipc event knows. Such a capability registers a factory instead of an
// object: `registerCapability(ipc, opml, ({ sender }) => handlers)`. Why this shape:
//  - the sender comes from the event Electron builds, never from the renderer's arguments, so a
//    page can't name another window (a trailing `ctx` argument could be forged by an extra arg);
//  - the handler factories that need no sender (AI, sync, update, …) keep their shapes, and
//    `HandlersOf` stays "the calls, with unknown arguments";
//  - state that outlives a call (OPML's last saved path) lives in the caller's scope, around the
//    factory, exactly where it lives today around the `ipcMain.handle` lines.
// The factory runs once at registration with no sender, so a missing or extra handler fails at
// startup like an object's, and then once per call. It must only build the object: read `sender`
// inside a handler, never in the factory's body, which would run at startup with none.
// `sender` is `unknown` here; the caller narrows it (`BrowserWindow.fromWebContents`).
import {
  channelOf,
  type Capability,
  type Exact,
  type HandlersOf
} from '../../shared/bridge/declare'

/** Anything with ipcMain's `handle`, so the binding is testable without Electron. */
export interface IpcLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void
}

/** What a factory is given for each call: the `webContents` that sent it. */
export interface CallContext {
  readonly sender: unknown
}

type HandlerFn = (...args: unknown[]) => unknown

/** Throws unless `handlers` has a function for every declared call and nothing else. */
function check(cap: Capability, calls: readonly string[], handlers: object): void {
  const missing = calls.filter(
    (m) => typeof (handlers as Record<string, unknown>)[m] !== 'function'
  )
  if (missing.length > 0) throw new Error(`${cap.name} has no handler for ${missing.join(', ')}`)
  const extra = Object.keys(handlers).filter((key) => !calls.includes(key))
  if (extra.length > 0) throw new Error(`${cap.name} declares no call ${extra.join(', ')}`)
}

/** The ipc event's sender, read without trusting the event's shape. */
function senderOf(event: unknown): unknown {
  return typeof event === 'object' && event !== null && 'sender' in event ? event.sender : undefined
}

/**
 * Registers one handler per declared call. `handlers` is checked against the declaration twice:
 * by type (none missing, none extra, every argument `unknown`) and at run time as a backstop.
 */
export function registerCapability<C extends Capability, H extends HandlersOf<C>>(
  ipc: IpcLike,
  cap: C,
  handlers: Exact<H, HandlersOf<C>>
): void
/** The same, for handlers that need the window that sent each call (see the header). */
export function registerCapability<C extends Capability, H extends HandlersOf<C>>(
  ipc: IpcLike,
  cap: C,
  handlers: (ctx: CallContext) => Exact<H, HandlersOf<C>>
): void
export function registerCapability(
  ipc: IpcLike,
  cap: Capability,
  handlers: object | ((ctx: CallContext) => object)
): void {
  const calls = Object.keys(cap.members).filter((m) => cap.members[m].kind === 'call')
  const resolve: (event: unknown) => Record<string, HandlerFn> =
    typeof handlers === 'function'
      ? (event) => handlers({ sender: senderOf(event) }) as Record<string, HandlerFn>
      : () => handlers as Record<string, HandlerFn>
  // Checked before any channel is taken, so a refusal leaves nothing half-registered.
  check(cap, calls, resolve(undefined))
  for (const member of calls) {
    ipc.handle(channelOf(cap, member), (event, ...args) => resolve(event)[member](...args))
  }
}
