// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  createTrayController,
  trayMenuTemplate,
  type MenuItemSpec,
  type TrayActions,
  type TrayLabels,
  type TrayLike
} from './tray'

const labels = (over: Partial<TrayLabels> = {}): TrayLabels => ({
  open: 'Open Raven',
  refreshNow: 'Refresh now',
  quit: 'Quit',
  tooltip: 'Raven Reader',
  ...over
})
const actions = (): TrayActions => ({ open: vi.fn(), refreshNow: vi.fn(), quit: vi.fn() })

function fakeTray(): TrayLike & {
  destroy: ReturnType<typeof vi.fn>
  menus: unknown[]
  tips: string[]
} {
  const t = {
    menus: [] as unknown[],
    tips: [] as string[],
    setContextMenu: (m: unknown) => t.menus.push(m),
    setToolTip: (s: string) => t.tips.push(s),
    destroy: vi.fn(),
    on: vi.fn()
  }
  return t as never
}

describe('trayMenuTemplate', () => {
  it('offers Open, Refresh now, a separator and Quit, wired to the actions', () => {
    const a = actions()
    const items = trayMenuTemplate(labels(), a)
    expect(items.map((i) => i.label ?? i.type)).toEqual([
      'Open Raven',
      'Refresh now',
      'separator',
      'Quit'
    ])
    items[0].click!()
    items[1].click!()
    items[3].click!()
    expect(a.open).toHaveBeenCalled()
    expect(a.refreshNow).toHaveBeenCalled()
    expect(a.quit).toHaveBeenCalled()
  })
})

describe('tray controller', () => {
  function make(create: () => TrayLike | null, clickOpens = false) {
    const built: MenuItemSpec[][] = []
    const a = actions()
    const c = createTrayController({
      create,
      buildMenu: (t) => (built.push(t), t),
      labels: () => labels(),
      actions: a,
      clickOpens
    })
    return { c, built, a }
  }

  it('creates one icon however often it is shown, and fills in its menu and tooltip', () => {
    const tray = fakeTray()
    const create = vi.fn(() => tray)
    const { c } = make(create)
    expect(c.show()).toBe(true)
    expect(c.show()).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
    expect(tray.tips).toEqual(['Raven Reader'])
    expect(tray.menus).toHaveLength(1)
    expect(c.visible).toBe(true)
  })

  it('reports false when the system gives no icon, or throws', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(make(() => null).c.show()).toBe(false)
    const { c } = make(() => {
      throw new Error('no tray')
    })
    expect(c.show()).toBe(false)
    expect(c.visible).toBe(false)
  })

  it('hide destroys it, and show makes a new one', () => {
    const trays = [fakeTray(), fakeTray()]
    const { c } = make(() => trays.shift()!)
    c.show()
    const first = c
    first.hide()
    expect(c.visible).toBe(false)
    expect(c.show()).toBe(true)
    c.hide()
    c.hide()
  })

  it('relabel rebuilds the menu only while shown', () => {
    const tray = fakeTray()
    const { c, built } = make(() => tray)
    c.relabel()
    expect(built).toHaveLength(0)
    c.show()
    c.relabel()
    expect(built).toHaveLength(2)
  })

  it('a click opens the window only where the platform does not open the menu itself', () => {
    const tray = fakeTray()
    make(() => tray, true).c.show()
    expect(tray.on).toHaveBeenCalledWith('click', expect.any(Function))
    const mac = fakeTray()
    make(() => mac, false).c.show()
    expect(mac.on).not.toHaveBeenCalled()
  })
})
