// The shell calls the renderer may make: open a link, and the macOS share menu. Kept free of
// Electron imports so it can be tested in plain Node; ipc.ts supplies the real dependencies.
// It returns a factory because the share menu needs the window that made the call, which only the
// ipc event knows (the sender-factory shape of `bridge/register.ts`).
import { isSafeExternalUrl } from '../shared/url'

export interface ShellDeps {
  openExternal(url: string): Promise<void>
  /** Read at call time, as `process.platform` is today. */
  platform(): string
  /** Pops the system share menu over the window that owns `sender`, if there is one. */
  popupShare(texts: string[], urls: string[], sender: unknown): void
}

export interface ShellHandlers {
  openExternal(url: unknown): Promise<boolean>
  share(payload: unknown): 'unsupported' | 'shared'
}

export function createShellHandlers(deps: ShellDeps): (ctx: { sender: unknown }) => ShellHandlers {
  return ({ sender }) => ({
    async openExternal(url) {
      if (typeof url !== 'string' || !isSafeExternalUrl(url)) return false
      await deps.openExternal(url)
      return true
    },
    share(payload) {
      const { title, url } = (payload ?? {}) as { title?: unknown; url?: unknown }
      if (deps.platform() !== 'darwin' || typeof url !== 'string' || !isSafeExternalUrl(url)) {
        return 'unsupported'
      }
      deps.popupShare([typeof title === 'string' ? title : ''], [url], sender)
      return 'shared'
    }
  })
}
