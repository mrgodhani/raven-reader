// Who may call the bridge (Electron's security checklist, item 17: validate `senderFrame`).
// Every bridge channel is answered only for the app's own page, in its top frame, in one of the
// main windows. A subframe, another origin, a navigated-away page and the hidden refresh worker
// (which has its own channels) are refused. No Electron import, so it is tested in plain Node.
//
// Like `register.ts`, a refusal adds nothing that could leak: the message is fixed, and neither
// the channel nor the arguments are in it or in a log.
import { originOf } from '../appUrl'
import type { IpcLike } from './register'

/** What main knows about the frame that sent an ipc call, read from the Electron event. */
export interface SenderInfo {
  /** The sending frame's URL; null when the frame is gone (navigated away or destroyed). */
  frameUrl: string | null
  /** True when the sending frame is its page's top frame (`senderFrame.parent === null`). */
  topFrame: boolean
  /** True when the sending webContents belongs to one of the app's main windows. */
  mainWindow: boolean
}

const REFUSED = 'Refused: the call did not come from the app'

/** True only for the app's own page, in its top frame, in a main window. */
export function isTrustedSender(info: SenderInfo, appOrigin: string): boolean {
  if (!info.mainWindow || !info.topFrame || info.frameUrl === null) return false
  const expected = originOf(appOrigin)
  if (expected === null) return false
  return originOf(info.frameUrl) === expected
}

/**
 * An IpcLike whose every handler first asks `trusted(event)`; an untrusted call is refused by
 * throwing, so the renderer's `invoke` rejects, and never reaches the handler. A trusted call
 * is untouched: same event, arguments, result and error.
 */
export function guardIpc(ipc: IpcLike, trusted: (event: unknown) => boolean): IpcLike {
  return {
    handle(channel, listener) {
      ipc.handle(channel, (event, ...args) => {
        if (!attempt(() => trusted(event))) throw new Error(REFUSED)
        return listener(event, ...args)
      })
    }
  }
}

/** The predicate's answer, with a throw counted as no. */
function attempt(check: () => boolean): boolean {
  try {
    return check() === true
  } catch {
    return false
  }
}

/** Reads a property without trusting the object: a getter on a destroyed frame can throw. */
function read(target: unknown, key: string): unknown {
  if (typeof target !== 'object' || target === null) return undefined
  try {
    return (target as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

/** Reads SenderInfo from an Electron IpcMainInvokeEvent-shaped value without trusting its shape. */
export function senderInfoOf(
  event: unknown,
  isMainWindow: (sender: unknown) => boolean
): SenderInfo {
  const frame = read(event, 'senderFrame')
  const url = read(frame, 'url')
  const mainWindow = attempt(() => isMainWindow(read(event, 'sender')))
  if (typeof frame !== 'object' || frame === null) {
    return { frameUrl: null, topFrame: false, mainWindow: false }
  }
  return {
    frameUrl: typeof url === 'string' ? url : null,
    topFrame: read(frame, 'parent') === null,
    mainWindow
  }
}
