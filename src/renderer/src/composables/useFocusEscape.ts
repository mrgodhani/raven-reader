import { useEventListener } from '@vueuse/core'
import { isPopupOpen } from '@/lib/popup'
import { useUiStore } from '@/stores/ui'

/**
 * Esc leaves Focus, unless it belongs to something else: an open dialog, popover, menu or listbox
 * (found by role, because reka never sets `defaultPrevented` and its own listener runs after this
 * one; plan decision 5), an element in HTML full screen (a video Esc is leaving), an IME
 * composition, or a handler that already took the key. Call it from the component that owns the
 * hidden panes (AppShell); the listener goes away when that component unmounts.
 */
export function useFocusEscape(): void {
  const ui = useUiStore()
  useEventListener(window, 'keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !ui.focus) return
    if (e.isComposing || e.defaultPrevented) return
    if (isPopupOpen() || document.fullscreenElement) return
    ui.focus = false
  })
}
