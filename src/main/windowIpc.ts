// The `window` capability: the renderer tells main what colour to paint the Windows caption
// buttons, because only it knows which pane lies under them. Kept free of Electron imports so it
// can be tested in plain Node; index.ts supplies the real window lookup. It returns a factory
// because the style applies to the window that sent it (the sender-factory shape of
// `bridge/register.ts`). Whether a refusal has been logged outlives a call, so it lives here.
import { parseControlsStyle } from './windowChrome'

export interface TitleBarOverlay {
  color: string
  symbolColor: string
  height: number
}

export interface WindowDeps {
  platform: NodeJS.Platform
  /** The window that owns `sender`, or null or undefined when there is none. */
  windowFor(sender: unknown): unknown
  /** `BrowserWindow.setTitleBarOverlay` on that window. */
  setTitleBarOverlay(window: unknown, overlay: TitleBarOverlay): void
  log(message: string, error?: unknown): void
}

export interface WindowHandlers {
  setControlsStyle(style: unknown): void
}

export function createWindowHandlers(
  deps: WindowDeps
): (ctx: { sender: unknown }) => WindowHandlers {
  let refusalLogged = false

  return ({ sender }) => ({
    setControlsStyle(style) {
      // macOS draws traffic lights and Linux a system title bar: there is nothing to paint.
      if (deps.platform !== 'win32') return
      const parsed = parseControlsStyle(style)
      if (!parsed) {
        // Once, and without the value: a renderer bug would otherwise repeat on every change.
        if (!refusalLogged) {
          refusalLogged = true
          deps.log('Ignored a window-controls style that wasn’t two #rrggbb colours and a height')
        }
        return
      }
      const window = deps.windowFor(sender)
      if (!window) return
      try {
        deps.setTitleBarOverlay(window, {
          color: parsed.color,
          symbolColor: parsed.ink,
          height: parsed.height
        })
      } catch (error) {
        deps.log('Couldn’t paint the window controls', error)
      }
    }
  })
}
