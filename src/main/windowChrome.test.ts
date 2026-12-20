// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  chromeOptions,
  initialWindowWidth,
  minWindowWidth,
  parseControlsStyle
} from './windowChrome'
import { CAPTION_BUTTONS_HEIGHT } from '../shared/windowControls'

const ICON = '/resources/icon.png'

describe('chromeOptions', () => {
  it('keeps the macOS frame exactly as it was: inset traffic lights at 18, 18', () => {
    // Today's literal options, before chromeOptions existed. Light or dark changes nothing.
    const today = { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 } }
    expect(chromeOptions('darwin', ICON, false)).toStrictEqual(today)
    expect(chromeOptions('darwin', ICON, true)).toStrictEqual(today)
  })

  it('keeps the Linux frame exactly as it was: the system title bar and the icon', () => {
    expect(chromeOptions('linux', ICON, false)).toStrictEqual({ icon: ICON })
    expect(chromeOptions('linux', ICON, true)).toStrictEqual({ icon: ICON })
  })

  it('gives any other platform the Linux frame', () => {
    expect(chromeOptions('freebsd', ICON, false)).toStrictEqual({ icon: ICON })
  })

  it('hides the Windows title bar and paints the caption buttons in the light reader toolbar', () => {
    expect(chromeOptions('win32', ICON, false)).toStrictEqual({
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#ffffff', symbolColor: '#1b1b1f', height: CAPTION_BUTTONS_HEIGHT },
      icon: ICON
    })
  })

  it('paints the Windows caption buttons in the dark reader toolbar in dark mode', () => {
    expect(chromeOptions('win32', ICON, true)).toStrictEqual({
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#08090a', symbolColor: '#f4f5f6', height: CAPTION_BUTTONS_HEIGHT },
      icon: ICON
    })
  })

  it('hands back a fresh object each time, so a caller can’t change the next window’s frame', () => {
    const first = chromeOptions('win32', ICON, false)
    ;(first.titleBarOverlay as { color: string }).color = '#000000'
    expect(chromeOptions('win32', ICON, false).titleBarOverlay).toMatchObject({ color: '#ffffff' })
  })
})

describe('parseControlsStyle', () => {
  const good = { color: '#08090a', ink: '#F4F5F6', height: 52 }

  it('accepts two #rrggbb colours, in either case, and an integer height', () => {
    expect(parseControlsStyle(good)).toStrictEqual(good)
  })

  it('accepts the height range’s ends and refuses just outside them', () => {
    expect(parseControlsStyle({ ...good, height: 28 })).toStrictEqual({ ...good, height: 28 })
    expect(parseControlsStyle({ ...good, height: 64 })).toStrictEqual({ ...good, height: 64 })
    expect(parseControlsStyle({ ...good, height: 27 })).toBeNull()
    expect(parseControlsStyle({ ...good, height: 65 })).toBeNull()
  })

  it.each([
    ['a three-digit colour', { color: '#fff' }],
    ['an eight-digit colour', { color: '#08090aff' }],
    ['a colour without its #', { color: '08090a' }],
    ['a named colour', { color: 'black' }],
    ['a non-hex digit', { color: '#08090g' }],
    ['a CSS function', { color: 'rgb(0, 0, 0)' }],
    ['a colour with a trailing line', { color: '#08090a\n' }],
    ['a missing colour', { color: undefined }],
    ['a three-digit ink', { ink: '#fff' }],
    ['a non-string ink', { ink: 0xf4f5f6 }],
    ['a missing ink', { ink: undefined }],
    ['a fractional height', { height: 52.5 }],
    ['a string height', { height: '52' }],
    ['a NaN height', { height: Number.NaN }],
    ['an infinite height', { height: Number.POSITIVE_INFINITY }],
    ['a missing height', { height: undefined }]
  ])('refuses %s', (_name, change) => {
    expect(parseControlsStyle({ ...good, ...change })).toBeNull()
  })

  it('drops keys it doesn’t know, rebuilding the style from its own three', () => {
    const parsed = parseControlsStyle({ ...good, symbolColor: '#ff0000', extra: { a: 1 } })
    expect(parsed).toStrictEqual(good)
    expect(Object.keys(parsed ?? {}).sort()).toEqual(['color', 'height', 'ink'])
  })

  it.each([null, undefined, 'style', 52, true, ['#08090a', '#f4f5f6', 52]])(
    'refuses %j, which is not a style object',
    (value) => {
      expect(parseControlsStyle(value)).toBeNull()
    }
  )
})

describe('minWindowWidth', () => {
  it.each([
    [2560, 1240],
    [1240, 1240],
    [1241, 1240],
    // A 1920 px screen at 175 %.
    [1097, 1097],
    [800, 800],
    // A broken display report never makes the window unusably narrow.
    [500, 800],
    [0, 800],
    [-1, 800]
  ])('gives a %i px work area a minimum width of %i px', (workArea, min) => {
    expect(minWindowWidth(workArea)).toBe(min)
  })

  it('rounds a fractional work area down, as setMinimumSize takes whole pixels', () => {
    expect(minWindowWidth(1097.6)).toBe(1097)
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'falls back to the full 1240 px when the work area is %d',
    (workArea) => {
      expect(minWindowWidth(workArea)).toBe(1240)
    }
  )
})

describe('initialWindowWidth', () => {
  it.each([
    [2560, 1360],
    [1360, 1360],
    // Never wider than the screen it opens on.
    [1280, 1280],
    [1097, 1097],
    // Never narrower than its own minimum, either.
    [500, 800]
  ])('opens on a %i px work area at %i px wide', (workArea, width) => {
    expect(initialWindowWidth(workArea)).toBe(width)
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    'opens at the usual 1360 px when the work area is %d',
    (workArea) => {
      expect(initialWindowWidth(workArea)).toBe(1360)
    }
  )
})
