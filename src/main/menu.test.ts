// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { createTranslator } from '../shared/i18n/translate'
import { pseudoCatalog } from '../shared/i18n/pseudo'
import en from '../shared/i18n/catalogs/en.json'
import { bundledCatalogs } from '../shared/i18n/catalogs/bundled'
import { LOCALES } from '../shared/i18n/locales'
import { buildMenuTemplate, createMenuController } from './menu'

const english = createTranslator({ locale: 'en', catalog: en, fallback: en })
const pseudo = createTranslator({
  locale: 'en',
  catalog: pseudoCatalog(en, 'en-XA'),
  fallback: en
})

type Item = MenuItemConstructorOptions

function walk(items: readonly Item[]): Item[] {
  return items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? walk(item.submenu) : [])])
}
const roles = (template: readonly Item[]): string[] =>
  walk(template).flatMap((i) => (i.role ? [String(i.role)] : []))
const top = (template: readonly Item[]): (string | undefined)[] => template.map((i) => i.label)

describe('buildMenuTemplate structure', () => {
  it('keeps Electron’s default structure on macOS: app menu, Edit, View, Window', () => {
    const t = buildMenuTemplate(english, 'darwin', false)
    expect(top(t)).toEqual(['Raven Reader', 'Edit', 'View', 'Window'])
    const app = (t[0].submenu as Item[]).flatMap((i) => (i.role ? [i.role] : []))
    expect(app).toEqual(['about', 'services', 'hide', 'hideOthers', 'unhide', 'quit'])
    const edit = walk(t[1].submenu as Item[]).map((i) => i.role)
    expect(edit).toEqual(
      expect.arrayContaining(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', 'startSpeaking'])
    )
  })

  it('gives Windows the same template as Linux', () => {
    expect(buildMenuTemplate(english, 'win32', false)).toEqual(
      buildMenuTemplate(english, 'linux', false)
    )
  })

  it('has File with Quit, Edit, View and Window on Linux, and no app menu', () => {
    const t = buildMenuTemplate(english, 'linux', false)
    expect(top(t)).toEqual(['File', 'Edit', 'View', 'Window'])
    expect(roles([t[0]])).toEqual(['quit'])
    expect(roles(t)).not.toContain('services')
    expect(roles(t)).not.toContain('startSpeaking')
  })

  it('has the View zoom and full-screen items on both platforms', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const view = buildMenuTemplate(english, platform, false).find((i) => i.label === 'View')!
      expect(roles([view])).toEqual(['resetZoom', 'zoomIn', 'zoomOut', 'togglefullscreen'])
    }
  })

  it('drops Electron’s Help menu', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const template = buildMenuTemplate(english, platform, true)
      expect(roles(template)).not.toContain('help')
      expect(top(template)).not.toContain('Help')
    }
  })
})

describe('development tools', () => {
  const DEV_ROLES = ['reload', 'forceReload', 'toggleDevTools']

  it('a packaged template contains none of Reload, Force Reload or Developer Tools', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const template = buildMenuTemplate(english, platform, false)
      for (const role of DEV_ROLES) expect(roles(template)).not.toContain(role)
      const labels = walk(template).map((i) => i.label ?? '')
      expect(labels.join('|')).not.toMatch(/reload|developer tools/i)
    }
  })

  it('a development template has all three, at the top of View', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const template = buildMenuTemplate(english, platform, true)
      const view = template.find((i) => i.label === 'View')!
      expect((view.submenu as Item[]).slice(0, 3).map((i) => i.role)).toEqual(DEV_ROLES)
    }
  })
})

describe('translation', () => {
  it('labels every item itself, so the OS never supplies English', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const items = walk(buildMenuTemplate(pseudo, platform, false))
      // The macOS app menu is titled with the brand, which is never translated.
      for (const item of items.filter((i) => (i.role || i.submenu) && i.label !== 'Raven Reader')) {
        expect(item.label, String(item.role ?? 'submenu')).toMatch(/^\[/)
      }
    }
  })

  it('names the app in the app menu, About, Hide and Quit', () => {
    const [app] = buildMenuTemplate(english, 'darwin', false)
    const labels = (app.submenu as Item[]).flatMap((i) => (i.label ? [i.label] : []))
    expect(labels).toEqual([
      'About Raven Reader',
      'Services',
      'Hide Raven Reader',
      'Hide Others',
      'Show All',
      'Quit Raven Reader'
    ])
  })

  it('builds with every bundled language, with no missing key', () => {
    for (const { code } of LOCALES) {
      const t = createTranslator({ locale: code, catalog: bundledCatalogs[code], fallback: en })
      for (const platform of ['darwin', 'linux'] as const) {
        for (const item of walk(buildMenuTemplate(t, platform, false))) {
          expect(item.label ?? '', `${code} ${String(item.role)}`).not.toMatch(/^menu\./)
        }
      }
    }
  })
})

describe('createMenuController', () => {
  function setup(initial: 'en' | 'de' = 'en') {
    const installed: Item[][] = []
    const controller = createMenuController({
      platform: 'linux',
      dev: false,
      translatorFor: (code) =>
        createTranslator({ locale: code, catalog: bundledCatalogs[code], fallback: en }),
      install: (template) => installed.push(template),
      initial
    })
    return { installed, controller }
  }

  it('installs the menu once at start', () => {
    const { installed, controller } = setup()
    controller.install()
    expect(installed).toHaveLength(1)
    expect(top(installed[0])).toEqual(['File', 'Edit', 'View', 'Window'])
  })

  it('rebuilds when the language changes and not when it is the same', () => {
    const { installed, controller } = setup()
    controller.install()
    expect(controller.setLanguage('en')).toBe(false)
    expect(installed).toHaveLength(1)
    expect(controller.setLanguage('de')).toBe(true)
    expect(installed).toHaveLength(2)
    expect(top(installed[1])).not.toEqual(top(installed[0]))
  })

  it('is idempotent: the same language twice builds one menu', () => {
    const { installed, controller } = setup()
    controller.install()
    controller.setLanguage('fr')
    controller.setLanguage('fr')
    controller.setLanguage('fr')
    expect(installed).toHaveLength(2)
  })
})
