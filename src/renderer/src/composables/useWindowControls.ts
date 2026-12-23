import { computed, type ComputedRef } from 'vue'
import type { RavenApi } from '@shared/types'
import { useI18n } from '@/composables/useI18n'
import { platform } from '@/lib/backend'
import { useUiStore } from '@/stores/ui'

// The one answer to "how much room do the window's own buttons need, and where?". The window has
// no title bar, so the system draws its buttons over Raven's panes: on macOS the traffic lights at
// the physical top-left, on Windows the caption buttons at the physical top-right (in both
// directions). Which pane is under them depends on the interface direction and Focus.
//
// Four surfaces ask, each for its own value:
//
// - `band`: the height of a drag band at the top of the start-edge pane (the sidebar, the Settings
//   navigation), when the buttons sit over it. Bind it as the band element's `height`, and leave
//   the band out when it is undefined.
// - `start` / `end`: the `padding-inline-start` / `padding-inline-end` the reading pane's top bar
//   (the reader toolbar; Catch up's bar takes `end` only, since Focus never shows it) needs to
//   clear the buttons. Undefined means the bar keeps its own padding, so bind them in a `:style`
//   object, where an undefined value sets nothing.
// - `header`: the height of a solid header above the Settings content column's scroller (the
//   end-edge column), when Windows' buttons sit over it. Windows paints them as an opaque block,
//   so the page and its scrollbar must not run under them. Undefined keeps the column's own
//   transparent sticky strip inside the scroller.
//
// The values are CSS lengths and logical, never physical: the composable has already turned the
// buttons' physical corner into the inline side for the current direction.
//
//   darwin ltr: band 38px; start 96px only in Focus (the sidebar is hidden and the bar starts at
//               the window's left edge); end nothing.
//   darwin rtl: end 96px, Focus or not (the bar's end is at the window's left edge); no band. The
//               Settings strip's own 38 px already clears the traffic lights, so no header.
//   win32 ltr:  end and header from the overlay, Focus or not (the buttons are over the reading
//               pane's bar, or the Settings content header); no band, no start.
//   win32 rtl:  band from the overlay (the sidebar or Settings navigation is under the buttons);
//               start from the overlay only in Focus, where the sidebar is hidden and the bar
//               itself reaches the window's right edge, which is its start; no end, no header.
//   linux and a plain browser: nothing.
//
// On Windows the room is read from the Window Controls Overlay, never guessed: `env(titlebar-
// area-x|width|height)` describe the title-bar area the buttons leave free, so with the buttons
// on the right their width is `100vw - (x + width)`. The dev preview's `--wco-*` properties stand
// in for them in a browser. With neither defined (an overlay that is off, e.g. in full screen) the
// width and height are 0, so a bar keeps exactly its own 12 px padding and a band its 8 px gap.

export interface WindowInset {
  band: string | undefined
  start: string | undefined
  end: string | undefined
  header: string | undefined
}

/**
 * The traffic lights' room: 96 px across, 38 px down. From macOS 26 the three lights are 14 px wide
 * and span 60 px (12 px and 52 px before), so from `trafficLightPosition`'s 18 px they end at 78 px.
 * The same 18 px again on the far side keeps the bar's first button from crowding them.
 */
const MAC_WIDTH = '96px'
const MAC_HEIGHT = '38px'

/** The caption buttons' width at the physical right, from the area the overlay leaves free. */
const WIN_WIDTH =
  '100vw - (env(titlebar-area-x, var(--wco-x, 0px)) + env(titlebar-area-width, var(--wco-width, 100vw)))'
/** A bar's padding beside the caption buttons: its own `px-3` (12 px) plus their width. */
const WIN_INLINE = `calc(0.75rem + ${WIN_WIDTH})`
/** A band at the caption buttons' height, never less than the 8 px gap (`mt-2`) it replaces. */
const WIN_BAND = 'max(0.5rem, env(titlebar-area-height, var(--wco-height, 0px)))'

const NONE: WindowInset = { band: undefined, start: undefined, end: undefined, header: undefined }

/** The inset for a platform, an interface direction and whether Focus is on. */
export function windowControlsInset(
  os: RavenApi['platform'],
  dir: 'ltr' | 'rtl',
  focus: boolean
): WindowInset {
  if (os === 'darwin') {
    if (dir === 'rtl') return { ...NONE, end: MAC_WIDTH }
    return { ...NONE, band: MAC_HEIGHT, start: focus ? MAC_WIDTH : undefined }
  }
  if (os === 'win32') {
    if (dir === 'ltr') return { ...NONE, end: WIN_INLINE, header: WIN_BAND }
    return { ...NONE, band: WIN_BAND, start: focus ? WIN_INLINE : undefined }
  }
  return NONE
}

/** The inset for this window, following the interface direction and Focus. */
export function useWindowControls(): ComputedRef<WindowInset> {
  const os = platform()
  const { dir } = useI18n()
  const ui = useUiStore()
  return computed(() => windowControlsInset(os, dir.value, ui.focus))
}
