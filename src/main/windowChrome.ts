// The main window's frame and size, per platform, and the caption-button style the renderer may
// send. Pure (type-only Electron import), so it is tested in plain Node.
import type { BrowserWindowConstructorOptions } from 'electron'
import { CAPTION_BUTTONS_HEIGHT } from '../shared/windowControls'

export type ChromeOptions = Pick<
  BrowserWindowConstructorOptions,
  'titleBarStyle' | 'trafficLightPosition' | 'titleBarOverlay' | 'icon'
>

/** The colours and height the caption buttons take, as the renderer sends them. */
export interface ControlsStyle {
  color: string
  ink: string
  height: number
}

/**
 * The reader toolbar the caption buttons first sit over: `--background` and `--foreground` from
 * main.css, and the caption-button height the renderer also sends. The renderer repaints them once
 * it knows its theme, direction and view; this only keeps the first frame from flashing the wrong
 * colour.
 */
const READER_TOOLBAR = {
  light: { color: '#ffffff', symbolColor: '#1b1b1f' },
  dark: { color: '#08090a', symbolColor: '#f4f5f6' },
  height: CAPTION_BUTTONS_HEIGHT
} as const

/** Which frame each platform gets. macOS and Linux keep exactly the options they had before. */
export function chromeOptions(
  platform: NodeJS.Platform,
  icon: string,
  dark: boolean
): ChromeOptions {
  if (platform === 'darwin') {
    return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 } }
  }
  if (platform === 'win32') {
    // Windows draws the caption buttons over Raven's own header; the renderer recolours them.
    const colours = dark ? READER_TOOLBAR.dark : READER_TOOLBAR.light
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...colours, height: READER_TOOLBAR.height },
      icon
    }
  }
  return { icon }
}

const HEX_COLOUR = /^#[0-9a-f]{6}$/i
const MIN_CONTROLS_HEIGHT = 28
const MAX_CONTROLS_HEIGHT = 64

/**
 * A caption-button style from the renderer, or null unless both colours are `#rrggbb` and the
 * height is a whole number of pixels from 28 to 64. Rebuilt from its three fields, so nothing
 * else the renderer put in the object reaches `setTitleBarOverlay`.
 */
export function parseControlsStyle(value: unknown): ControlsStyle | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { color, ink, height } = value as Record<string, unknown>
  if (typeof color !== 'string' || !HEX_COLOUR.test(color)) return null
  if (typeof ink !== 'string' || !HEX_COLOUR.test(ink)) return null
  if (typeof height !== 'number' || !Number.isInteger(height)) return null
  if (height < MIN_CONTROLS_HEIGHT || height > MAX_CONTROLS_HEIGHT) return null
  return { color, ink, height }
}

/** The narrowest the window may be where the display has room (PRODUCT.md › Window size). */
export const MIN_WINDOW_WIDTH = 1240
/** The floor under a broken display report, which would otherwise make the window unusable. */
const MIN_WINDOW_WIDTH_FLOOR = 800
export const MIN_WINDOW_HEIGHT = 580
const DEFAULT_WINDOW_WIDTH = 1360

/**
 * 1240 px, or the work area's width on a narrower display (a 1920 px screen at 175 % is 1097 px
 * wide), so the window never overflows the screen. Never below 800 px.
 */
export function minWindowWidth(workAreaWidth: number): number {
  if (!Number.isFinite(workAreaWidth)) return MIN_WINDOW_WIDTH
  const fits = Math.min(MIN_WINDOW_WIDTH, Math.floor(workAreaWidth))
  return Math.max(MIN_WINDOW_WIDTH_FLOOR, fits)
}

/** The usual 1360 px, but no wider than the work area and no narrower than the minimum. */
export function initialWindowWidth(workAreaWidth: number): number {
  if (!Number.isFinite(workAreaWidth)) return DEFAULT_WINDOW_WIDTH
  const fits = Math.min(DEFAULT_WINDOW_WIDTH, Math.floor(workAreaWidth))
  return Math.max(minWindowWidth(workAreaWidth), fits)
}
