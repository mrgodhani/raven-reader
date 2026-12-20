// Development-only: `?platform=win32` makes the renderer behave as on Windows (see preview.ts).
// `useWindowControls` reads `env(titlebar-area-*)` with these custom properties as the fallback, so
// the Windows layout can be reviewed in a plain browser.
import { setPlatformOverride } from '@/lib/backend'
import { setBridge } from '@/lib/bridge/port'
import { CAPTION_BUTTONS_HEIGHT } from '@shared/windowControls'

/**
 * What Windows draws over the header at 100 % scale: three caption buttons, 138 px wide in all, at
 * the height main first gives them.
 */
export const WIN_CONTROLS = { width: 138, height: CAPTION_BUTTONS_HEIGHT } as const

const MARKER = 'data-win-controls'

/** The platform `?platform=` asks for (only win32 is supported), or null. */
export function parsePlatformParam(search: string): 'win32' | null {
  return new URLSearchParams(search).get('platform') === 'win32' ? 'win32' : null
}

function drawStandIn(): void {
  if (document.querySelector(`[${MARKER}]`)) return
  const el = document.createElement('div')
  el.setAttribute(MARKER, '')
  el.setAttribute('aria-hidden', 'true')
  // Inline, physical right: Windows draws the buttons at the physical top-right in both
  // directions, so this must not flip in RTL. (The i18n architecture test only reads classes.)
  Object.assign(el.style, {
    position: 'fixed',
    // Windows keeps minimise, maximise, close in this order in right-to-left too.
    direction: 'ltr',
    top: '0px',
    right: '0px',
    width: `${WIN_CONTROLS.width}px`,
    height: `${WIN_CONTROLS.height}px`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-around',
    background: 'color-mix(in srgb, currentColor 8%, transparent)',
    font: '14px/1 system-ui, sans-serif',
    pointerEvents: 'none',
    zIndex: '2147483647'
  })
  // Plain glyphs, not translatable text: minimise, maximise, close.
  for (const glyph of ['\u2014', '\u2610', '\u2715']) {
    const span = document.createElement('span')
    span.textContent = glyph
    el.append(span)
  }
  document.body.append(el)
}

/** Applies `?platform=win32`; returns whether it did. Does nothing outside a development build. */
export function applyPlatformPreview(search: string): boolean {
  if (!import.meta.env.DEV || !parsePlatformParam(search)) return false
  setPlatformOverride('win32')
  const root = document.documentElement
  root.dataset.platform = 'win32'
  // Chromium's titlebar-area-x/-width describe the free area the buttons leave, not the buttons:
  // with them on the right, x is 0 and width is the viewport less the buttons. The end inset is
  // therefore `100vw - (x + width)`.
  root.style.setProperty('--wco-x', '0px')
  root.style.setProperty('--wco-width', `calc(100vw - ${WIN_CONTROLS.width}px)`)
  root.style.setProperty('--wco-height', `${WIN_CONTROLS.height}px`)
  drawStandIn()
  // Main would hand the style to Windows; here the stand-in takes it, so a screenshot shows the
  // buttons in the colours Raven asked for. As in Chromium, the overlay's height becomes
  // titlebar-area-height.
  setBridge({
    window: {
      async setControlsStyle({ color, ink, height }) {
        const el = document.querySelector<HTMLElement>(`[${MARKER}]`)
        if (!el) return
        Object.assign(el.style, { background: color, color: ink, height: `${height}px` })
        root.style.setProperty('--wco-height', `${height}px`)
      }
    }
  })
  return true
}
