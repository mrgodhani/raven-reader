// The menu-bar item (macOS) or tray icon (Linux) that is shown while Raven keeps refreshing with no
// window. The icon and menu objects come from Electron and are injected, so the lifecycle is tested
// in plain Node.

export interface TrayLabels {
  open: string
  refreshNow: string
  quit: string
  tooltip: string
}

export interface TrayActions {
  open(): void
  refreshNow(): void
  quit(): void
}

export interface MenuItemSpec {
  label?: string
  type?: 'separator'
  click?: () => void
}

export interface TrayLike {
  setContextMenu(menu: unknown): void
  setToolTip(text: string): void
  destroy(): void
  on(event: 'click', listener: () => void): void
}

export function trayMenuTemplate(labels: TrayLabels, actions: TrayActions): MenuItemSpec[] {
  return [
    { label: labels.open, click: actions.open },
    { label: labels.refreshNow, click: actions.refreshNow },
    { type: 'separator' },
    { label: labels.quit, click: actions.quit }
  ]
}

export interface TrayController {
  /** Shows the icon if it isn't shown. False when the system gave none, so Raven won't stay running. */
  show(): boolean
  hide(): void
  /** Rebuilds the menu in the current language. */
  relabel(): void
  readonly visible: boolean
}

export function createTrayController(deps: {
  create(): TrayLike | null
  buildMenu(template: MenuItemSpec[]): unknown
  labels(): TrayLabels
  actions: TrayActions
  /** macOS opens the menu on a click by itself; elsewhere a click opens the window. */
  clickOpens: boolean
}): TrayController {
  let tray: TrayLike | null = null

  const fill = (t: TrayLike): void => {
    const labels = deps.labels()
    t.setToolTip(labels.tooltip)
    t.setContextMenu(deps.buildMenu(trayMenuTemplate(labels, deps.actions)))
  }

  return {
    show() {
      if (tray) return true
      try {
        tray = deps.create()
      } catch (error) {
        console.warn('Couldn’t create the tray icon', error)
        tray = null
      }
      if (!tray) return false
      fill(tray)
      if (deps.clickOpens) tray.on('click', deps.actions.open)
      return true
    },
    hide() {
      tray?.destroy()
      tray = null
    },
    relabel() {
      if (tray) fill(tray)
    },
    get visible() {
      return tray !== null
    }
  }
}
