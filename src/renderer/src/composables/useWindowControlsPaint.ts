import { onBeforeUnmount, onMounted, watch } from 'vue'
import { isWindows, useIsDark } from '@/composables/useApp'
import { useI18n } from '@/composables/useI18n'
import { bridge } from '@/lib/bridge/port'
import { useUiStore } from '@/stores/ui'
import { CAPTION_BUTTONS_HEIGHT } from '@shared/windowControls'

// Windows draws its caption buttons over Raven's own header, in one colour Raven gives it (hover
// and pressed are Windows' own, derived from it). This tells main the background and ink of
// whatever is under the buttons, so they read as part of that header.
//
// Each top-level view owns it while it is on screen: `AppShell` (the reader, Catch up, Focus)
// and `SettingsPage`. Settings is an async component, so a single caller in App.vue would sample
// before the page had drawn; an owner samples once it has mounted instead. The last style sent is
// shared, so the view that takes over sends nothing when its colours match.
//
// It samples rather than mapping view and direction to a token: the element under the buttons
// (top-right, 2 px in) is found with `elementFromPoint`, then the first ancestor with an opaque
// background gives the colour and its `color` the ink, with any translucent layer passed on the
// way (a dialog's scrim) drawn over both. That follows the theme, direction, view, Focus and open
// dialogs without a table to keep in step with the layout. Off Windows it does nothing at all.

export interface ControlsStyle {
  color: string
  ink: string
  height: number
}

/**
 * Draws CSS colours over each other, in order, on one empty pixel and answers it as `#rrggbb`,
 * or null when the result isn't opaque (or can't be drawn). Computed styles can be any CSS colour
 * (`rgb()`, `color(srgb …)`, `oklab()` from Tailwind's color-mix), and main accepts only hex.
 */
export type ColorReader = (layers: readonly string[]) => string | null

export interface PaintOptions {
  /** The element under the buttons. */
  under?: () => Element | null
  /** Turns CSS colours into hex; tests pass one, since jsdom has no canvas. */
  readColor?: ColorReader
}

const hex = (n: number): string => n.toString(16).padStart(2, '0')

/** The default `ColorReader`: lets the browser's canvas resolve any CSS colour. */
export const canvasColor: ColorReader = (layers) => {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.clearRect(0, 0, 1, 1)
  for (const layer of layers) {
    // A colour the canvas can't parse leaves `fillStyle` as it was; transparent paints nothing.
    ctx.fillStyle = 'rgba(0, 0, 0, 0)'
    ctx.fillStyle = layer
    ctx.fillRect(0, 0, 1, 1)
  }
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
  return a === 255 ? `#${hex(r)}${hex(g)}${hex(b)}` : null
}

/** A computed background that paints nothing. */
const isClear = (color: string): boolean => color === 'rgba(0, 0, 0, 0)' || color === 'transparent'

/**
 * The style for the buttons over `el`: the first opaque background from `el` up, and that
 * element's text colour drawn over it as the ink. Translucent backgrounds met on the way (a
 * dialog's 80 % black scrim, which sits over the page as a child of <body>) are drawn over both,
 * bottom to top, so the buttons dim with the page under them. Null when nothing opaque is found.
 */
export function controlsStyle(el: Element | null, readColor: ColorReader): ControlsStyle | null {
  // Top to bottom, as the walk meets them.
  const veils: string[] = []
  for (let node = el; node; node = node.parentElement) {
    const { backgroundColor, color: text } = getComputedStyle(node)
    if (!readColor([backgroundColor])) {
      if (!isClear(backgroundColor)) veils.push(backgroundColor)
      continue
    }
    const over = [...veils].reverse()
    const color = readColor([backgroundColor, ...over])
    const ink = readColor([backgroundColor, text, ...over])
    return color && ink ? { color, ink, height: CAPTION_BUTTONS_HEIGHT } : null
  }
  return null
}

/** What is under the buttons: 2 px inside the window's top-right corner, in either direction. */
function elementUnderControls(): Element | null {
  // jsdom has no elementFromPoint; a real window always does.
  if (typeof document.elementFromPoint !== 'function') return null
  return document.elementFromPoint(window.innerWidth - 2, 2)
}

let lastSent: string | null = null
let warned = false

/** Forgets the last style sent and the warning; for tests. */
export function resetWindowControlsPaint(): void {
  lastSent = null
  warned = false
}

async function send(style: ControlsStyle): Promise<void> {
  const key = `${style.color} ${style.ink} ${style.height}`
  if (key === lastSent) return
  lastSent = key
  try {
    await bridge().window.setControlsStyle(style)
  } catch (error) {
    // Not applied, so the same style may be tried again at the next change.
    if (lastSent === key) lastSent = null
    if (!warned) {
      warned = true
      console.warn('Couldn’t colour the window buttons', error)
    }
  }
}

/**
 * Keeps Windows' caption buttons in the colours of the header under them, while the calling view
 * is mounted: on mount, when the theme, direction, view, Settings section, Catch up or Focus
 * changes, and when a dialog opens or closes. Does nothing off Windows.
 */
export function useWindowControlsPaint(options: PaintOptions = {}): void {
  if (!isWindows()) return
  const under = options.under ?? elementUnderControls
  const readColor = options.readColor ?? canvasColor
  const dark = useIsDark()
  const { dir } = useI18n()
  const ui = useUiStore()

  let alive = true
  let queued = false
  // After the change has rendered (App.vue flips the `dark` class before render) and its styles
  // apply: one sample a frame, however many changes arrived together.
  function paint(): void {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      if (!alive) return
      const style = controlsStyle(under(), readColor)
      if (style) void send(style)
    })
  }

  // Dialogs (and their scrim) portal into <body> as its children: one is added when a dialog
  // opens, and removed once its exit animation has finished. Only <body>'s own children are
  // watched, so the app's own rendering never triggers a sample.
  const portals = new MutationObserver(paint)
  // The scrim fades in and out; its colour is already final while it fades, but sampling again
  // when a popup's animation ends (reka marks them with `data-state`) makes sure the last frame wins.
  const settled = (e: Event): void => {
    if (e.target instanceof Element && e.target.hasAttribute('data-state')) paint()
  }

  onMounted(() => {
    portals.observe(document.body, { childList: true })
    document.addEventListener('animationend', settled, true)
    paint()
  })
  watch(
    [dark, dir, () => ui.view, () => ui.settingsSection, () => ui.catchUp, () => ui.focus],
    paint,
    { flush: 'post' }
  )
  onBeforeUnmount(() => {
    alive = false
    portals.disconnect()
    document.removeEventListener('animationend', settled, true)
  })
}
