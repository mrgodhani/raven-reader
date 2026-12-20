import { computed, type ComputedRef } from 'vue'
import type { RavenApi } from '@shared/types'
import { useI18n } from '@/composables/useI18n'
import { platform } from '@/lib/backend'
import { useUiStore } from '@/stores/ui'

// The one answer to "how much room do the window's own buttons need, and where?". The window has
// no title bar, so the system draws its buttons over Raven's panes: on macOS the traffic lights at
// the physical top-left. Which pane is under them depends on the interface direction and Focus.
//
// Three surfaces ask, each for its own value:
//
// - `band`: the height of a drag band at the top of the start-edge pane (the sidebar, the Settings
//   navigation), when the buttons sit over it. Bind it as the band element's `height`, and leave
//   the band out when it is undefined.
// - `start` / `end`: the `padding-inline-start` / `padding-inline-end` the reading pane's top bar
//   (the reader toolbar; Catch up's bar takes `end` only, since Focus never shows it) needs to
//   clear the buttons. Undefined means the bar keeps its own padding, so bind them in a `:style`
//   object, where an undefined value sets nothing.
//
// The values are CSS lengths and logical, never physical: the composable has already turned the
// buttons' physical corner into the inline side for the current direction.
//
//   darwin ltr: band 38px; start 80px only in Focus (the sidebar is hidden and the bar starts at
//               the window's left edge); end nothing.
//   darwin rtl: end 80px, Focus or not (the bar's end is at the window's left edge); no band.
//   linux, win32 and a plain browser: nothing. (Windows' caption-button inset comes later.)

export interface WindowInset {
  band: string | undefined
  start: string | undefined
  end: string | undefined
}

/** The traffic lights' room: 80 px across, 38 px down. */
const MAC_WIDTH = '80px'
const MAC_HEIGHT = '38px'

const NONE: WindowInset = { band: undefined, start: undefined, end: undefined }

/** The inset for a platform, an interface direction and whether Focus is on. */
export function windowControlsInset(
  os: RavenApi['platform'],
  dir: 'ltr' | 'rtl',
  focus: boolean
): WindowInset {
  if (os !== 'darwin') return NONE
  if (dir === 'rtl') return { band: undefined, start: undefined, end: MAC_WIDTH }
  return { band: MAC_HEIGHT, start: focus ? MAC_WIDTH : undefined, end: undefined }
}

/** The inset for this window, following the interface direction and Focus. */
export function useWindowControls(): ComputedRef<WindowInset> {
  const os = platform()
  const { dir } = useI18n()
  const ui = useUiStore()
  return computed(() => windowControlsInset(os, dir.value, ui.focus))
}
