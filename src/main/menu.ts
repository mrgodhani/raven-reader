// The application menu. `buildMenuTemplate` is pure (Electron types only, no Electron runtime), so
// it is tested in plain Node; `createMenuController` is the small piece that installs it and
// rebuilds it when the language changes, with Electron's `Menu` injected.
import type { MenuItemConstructorOptions } from 'electron'
import type { LocaleCode } from '../shared/i18n/locales'
import type { Translate } from '../shared/i18n/translate'

type Item = MenuItemConstructorOptions

const APP_NAME = 'Raven Reader' // the brand, the same in every language
const SEPARATOR: Item = { type: 'separator' }

/**
 * Electron's default menu, structure and shortcuts kept, with every label set by Raven so the OS
 * never supplies English: on macOS the app menu, Edit (with Speech), View and Window; elsewhere
 * File, Edit, View and Window. Help (which links to electronjs.org) is left out. Reload, Force
 * Reload and Developer Tools exist only when `dev` is true, and stay English: they are developer
 * tools, not interface.
 */
export function buildMenuTemplate(t: Translate, platform: NodeJS.Platform, dev: boolean): Item[] {
  const mac = platform === 'darwin'
  const name = { name: APP_NAME }

  const appMenu: Item = {
    label: APP_NAME,
    submenu: [
      { role: 'about', label: t('menu.about', name) },
      SEPARATOR,
      { role: 'services', label: t('menu.services') },
      SEPARATOR,
      { role: 'hide', label: t('menu.hide', name) },
      { role: 'hideOthers', label: t('menu.hideOthers') },
      { role: 'unhide', label: t('menu.showAll') },
      SEPARATOR,
      { role: 'quit', label: t('menu.quit', name) }
    ]
  }

  const fileMenu: Item = {
    label: t('menu.file'),
    submenu: [{ role: 'quit', label: t('menu.quit', name) }]
  }

  const editMenu: Item = {
    label: t('menu.edit'),
    submenu: [
      { role: 'undo', label: t('menu.undo') },
      { role: 'redo', label: t('menu.redo') },
      SEPARATOR,
      { role: 'cut', label: t('menu.cut') },
      { role: 'copy', label: t('menu.copy') },
      { role: 'paste', label: t('menu.paste') },
      { role: 'pasteAndMatchStyle', label: t('menu.pasteAndMatchStyle') },
      { role: 'delete', label: t('menu.delete') },
      { role: 'selectAll', label: t('menu.selectAll') },
      ...(mac
        ? [
            SEPARATOR,
            {
              label: t('menu.speech'),
              submenu: [
                { role: 'startSpeaking', label: t('menu.startSpeaking') },
                { role: 'stopSpeaking', label: t('menu.stopSpeaking') }
              ]
            } satisfies Item
          ]
        : [])
    ]
  }

  const devItems: Item[] = dev
    ? [
        { role: 'reload', label: 'Reload' },
        { role: 'forceReload', label: 'Force Reload' },
        { role: 'toggleDevTools', label: 'Toggle Developer Tools' },
        SEPARATOR
      ]
    : []

  const viewMenu: Item = {
    label: t('menu.view'),
    submenu: [
      ...devItems,
      { role: 'resetZoom', label: t('menu.actualSize') },
      { role: 'zoomIn', label: t('menu.zoomIn') },
      { role: 'zoomOut', label: t('menu.zoomOut') },
      SEPARATOR,
      { role: 'togglefullscreen', label: t('menu.toggleFullScreen') }
    ]
  }

  const windowMenu: Item = {
    label: t('menu.window'),
    submenu: mac
      ? [
          { role: 'minimize', label: t('menu.minimize') },
          { role: 'zoom', label: t('menu.zoom') },
          SEPARATOR,
          { role: 'front', label: t('menu.bringAllToFront') }
        ]
      : [
          { role: 'minimize', label: t('menu.minimize') },
          { role: 'zoom', label: t('menu.zoom') },
          { role: 'close', label: t('menu.close') }
        ]
  }

  return mac
    ? [appMenu, editMenu, viewMenu, windowMenu]
    : [fileMenu, editMenu, viewMenu, windowMenu]
}

export interface MenuController {
  /** Builds and installs the menu for the current language. */
  install(): void
  /** Rebuilds for a new language. Returns false, and does nothing, when it is already current. */
  setLanguage(code: LocaleCode): boolean
}

export function createMenuController(options: {
  platform: NodeJS.Platform
  dev: boolean
  translatorFor: (code: LocaleCode) => Translate
  install: (template: Item[]) => void
  initial: LocaleCode
}): MenuController {
  let current = options.initial
  const build = (): void =>
    options.install(
      buildMenuTemplate(options.translatorFor(current), options.platform, options.dev)
    )
  return {
    install: build,
    setLanguage(code) {
      if (code === current) return false
      current = code
      build()
      return true
    }
  }
}
