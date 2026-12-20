import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { defineComponent, h } from 'vue'
import type { RavenApi } from '@shared/types'
import { setSessionLanguage, useI18n } from '@/composables/useI18n'
import { setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useI18nTestReset } from '@/test/i18nSetup'
import {
  canvasColor,
  CONTROLS_HEIGHT,
  controlsStyle,
  resetWindowControlsPaint,
  useWindowControlsPaint,
  type ColorReader,
  type ControlsStyle,
  type PaintOptions
} from './useWindowControlsPaint'

const fakePlatform = vi.hoisted(() => ({ value: null as RavenApi['platform'] | null }))
vi.mock('@/lib/backend', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/backend')>()
  return { ...real, platform: () => fakePlatform.value ?? real.platform() }
})

useI18nTestReset()

// The two surfaces that can be under the buttons, in each theme, as main.css would colour them.
// jsdom has a cascade and inherits `color`, but no layout and no Tailwind, so the fixture is
// plain CSS.
const FIXTURE_CSS = `
  .reader { background-color: rgb(255, 255, 255); color: rgb(27, 27, 31) }
  .dark .reader { background-color: rgb(8, 9, 10); color: rgb(244, 245, 246) }
  .sidebar { background-color: rgb(247, 247, 248); color: rgb(60, 60, 67) }
  .dark .sidebar { background-color: rgb(16, 17, 19); color: rgb(200, 201, 204) }
`
const FIXTURE_HTML = `
  <aside class="sidebar"><div class="band" id="band"></div></aside>
  <main class="reader"><div class="toolbar" id="toolbar"><span id="icon">x</span></div></main>
`

/** A test stand-in for the canvas: `rgb()` to `#rrggbb`, anything with alpha < 1 is not opaque. */
const fakeReader: ColorReader = (layers) => {
  let out: string | null = null
  for (const layer of layers) {
    const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(layer)
    if (!m) continue
    if (m[4] !== undefined && Number(m[4]) < 1) continue
    out = '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')
  }
  return out
}

const LIGHT_READER = { color: '#ffffff', ink: '#1b1b1f', height: 51 }
const DARK_READER = { color: '#08090a', ink: '#f4f5f6', height: 51 }
const LIGHT_SIDEBAR = { color: '#f7f7f8', ink: '#3c3c43', height: 51 }

let style: HTMLStyleElement
let wrapper: VueWrapper | undefined
let sent: Mock<(style: ControlsStyle) => Promise<void>>
let elementFromPoint: Mock<(x: number, y: number) => Element | null>

beforeEach(async () => {
  resetWindowControlsPaint()
  await useSettingsStore().init(createMemoryBackend())
  style = document.createElement('style')
  style.textContent = FIXTURE_CSS
  document.head.append(style)
  document.body.innerHTML = FIXTURE_HTML
  sent = vi.fn<(style: ControlsStyle) => Promise<void>>(async () => undefined)
  setBridge({ window: { setControlsStyle: sent } })
  // What a real window would find at the buttons: the toolbar in left to right, the sidebar's
  // band in right to left (jsdom has no layout, nor `elementFromPoint`).
  elementFromPoint = vi.fn(() =>
    document.getElementById(document.documentElement.dir === 'rtl' ? 'band' : 'toolbar')
  )
  ;(document as unknown as { elementFromPoint: unknown }).elementFromPoint = elementFromPoint
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  style.remove()
  document.body.innerHTML = ''
  document.documentElement.classList.remove('dark')
  document.documentElement.removeAttribute('dir')
  delete (document as unknown as { elementFromPoint?: unknown }).elementFromPoint
  fakePlatform.value = null
  vi.restoreAllMocks()
})

/** Mounts one owner of the buttons' colours; `dir` is mirrored onto <html> as App.vue does. */
function mountOwner(options: PaintOptions = { readColor: fakeReader }): VueWrapper {
  wrapper = mount(
    defineComponent({
      setup() {
        const { dir } = useI18n()
        useWindowControlsPaint(options)
        return () => h('div', { 'data-dir': dir.value })
      }
    }),
    { attachTo: document.body }
  )
  return wrapper
}

async function setDir(dir: 'ltr' | 'rtl'): Promise<void> {
  document.documentElement.dir = dir
  if (dir === 'rtl') await setSessionLanguage('ar')
}

describe('controlsStyle', () => {
  it('takes the first opaque background up from the element, and its ink', () => {
    expect(controlsStyle(document.getElementById('icon'), fakeReader)).toEqual(LIGHT_READER)
    expect(controlsStyle(document.getElementById('band'), fakeReader)).toEqual(LIGHT_SIDEBAR)
  })

  it('sends the header height less its 1 px bottom border, so the hairline runs under them', () => {
    // The reader toolbar and Catch up's bar are `h-[52px]` with a `border-b` inside that height.
    expect(CONTROLS_HEIGHT).toBe(51)
  })

  it('answers null with nothing under the buttons, or no opaque background above it', () => {
    expect(controlsStyle(null, fakeReader)).toBeNull()
    document.body.innerHTML = '<div id="loose"></div>'
    expect(controlsStyle(document.getElementById('loose'), fakeReader)).toBeNull()
  })
})

describe('canvasColor', () => {
  // jsdom has no canvas, so the 2D context is faked: it records the fills and reports one pixel.
  function fakeCanvas(pixel: [number, number, number, number]) {
    const fills: string[] = []
    const ctx = {
      fillStyle: '',
      clearRect: vi.fn(),
      fillRect: vi.fn(function (this: { fillStyle: string }) {
        fills.push(this.fillStyle)
      }),
      getImageData: vi.fn(() => ({ data: Uint8ClampedArray.from(pixel) }))
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D
    )
    return fills
  }

  it('draws each layer over the last on one pixel and reads it back as #rrggbb', () => {
    const fills = fakeCanvas([8, 9, 255, 255])
    expect(canvasColor(['oklab(0.2 0 0)', 'color(srgb 1 1 1 / 0.5)'])).toBe('#0809ff')
    expect(fills).toEqual(['oklab(0.2 0 0)', 'color(srgb 1 1 1 / 0.5)'])
  })

  it('answers null for a pixel that is not opaque (transparent, or a translucent colour)', () => {
    fakeCanvas([0, 0, 0, 0])
    expect(canvasColor(['rgba(0, 0, 0, 0)'])).toBeNull()
    fakeCanvas([10, 10, 10, 128])
    expect(canvasColor(['rgba(20, 20, 20, 0.5)'])).toBeNull()
  })

  it('answers null without a 2D context', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    expect(canvasColor(['rgb(1, 2, 3)'])).toBeNull()
  })
})

describe('useWindowControlsPaint', () => {
  it('colours the buttons like the reader toolbar under them, when it mounts', async () => {
    fakePlatform.value = 'win32'
    mountOwner()
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    expect(sent).toHaveBeenCalledWith(LIGHT_READER)
    // 2 px inside the window's top-right corner, where Windows draws the buttons.
    expect(elementFromPoint).toHaveBeenCalledWith(window.innerWidth - 2, 2)
  })

  it('repaints them dark when the theme turns dark', async () => {
    fakePlatform.value = 'win32'
    mountOwner()
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    document.documentElement.classList.add('dark')
    useSettingsStore().state.theme = 'dark'
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2))
    expect(sent).toHaveBeenLastCalledWith(DARK_READER)
  })

  it('takes the sidebar’s colours in right to left, where the sidebar is under them', async () => {
    fakePlatform.value = 'win32'
    mountOwner()
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    await setDir('rtl')
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2))
    expect(sent).toHaveBeenLastCalledWith(LIGHT_SIDEBAR)
  })

  it('takes the dark sidebar’s colours in right to left and dark', async () => {
    fakePlatform.value = 'win32'
    document.documentElement.classList.add('dark')
    useSettingsStore().state.theme = 'dark'
    await setDir('rtl')
    mountOwner()
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    expect(sent).toHaveBeenCalledWith({ color: '#101113', ink: '#c8c9cc', height: 51 })
  })

  it('repaints when Focus, the view, the Settings section or Catch up changes', async () => {
    fakePlatform.value = 'win32'
    mountOwner()
    await vi.waitFor(() => expect(elementFromPoint).toHaveBeenCalledTimes(1))
    const ui = useUiStore()
    const steps: (() => void)[] = [
      () => (ui.focus = true),
      () => (ui.view = 'settings'),
      () => (ui.settingsSection = 'about'),
      () => (ui.catchUp = { kind: 'all' })
    ]
    for (const [i, step] of steps.entries()) {
      step()
      await vi.waitFor(() => expect(elementFromPoint).toHaveBeenCalledTimes(i + 2))
    }
  })

  it('does not send a style equal to the last one sent', async () => {
    fakePlatform.value = 'win32'
    mountOwner()
    await vi.waitFor(() => expect(elementFromPoint).toHaveBeenCalledTimes(1))
    useUiStore().settingsSection = 'about'
    await vi.waitFor(() => expect(elementFromPoint).toHaveBeenCalledTimes(2))
    // A second owner (the next view) finding the same colours sends nothing either.
    wrapper!.unmount()
    mountOwner()
    await vi.waitFor(() => expect(elementFromPoint).toHaveBeenCalledTimes(3))
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it.each(['darwin', 'linux', 'web'] as const)('sends nothing on %s', async (os) => {
    fakePlatform.value = os
    mountOwner()
    useUiStore().focus = true
    useSettingsStore().state.theme = 'dark'
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(elementFromPoint).not.toHaveBeenCalled()
    expect(sent).not.toHaveBeenCalled()
  })

  it('logs a refused call once, and tries the same style again at the next change', async () => {
    fakePlatform.value = 'win32'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    sent.mockRejectedValue(new Error('no window'))
    mountOwner()
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    useUiStore().settingsSection = 'about'
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when it cannot read the colours (no canvas)', async () => {
    fakePlatform.value = 'win32'
    mountOwner({ readColor: () => null })
    await vi.waitFor(() => expect(elementFromPoint).toHaveBeenCalledTimes(1))
    expect(sent).not.toHaveBeenCalled()
  })

  it('stops after its owner unmounts', async () => {
    fakePlatform.value = 'win32'
    mountOwner()
    await vi.waitFor(() => expect(elementFromPoint).toHaveBeenCalledTimes(1))
    wrapper!.unmount()
    wrapper = undefined
    useUiStore().focus = true
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(elementFromPoint).toHaveBeenCalledTimes(1)
  })
})
