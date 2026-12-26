import { nextTick } from 'vue'

/**
 * What to go back to from a dialog: the button that is focused, or for a menu item its menu's
 * button, because the menu is gone by the time the dialog closes.
 */
function openerNow(): HTMLElement | null {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) return null
  const menu = active.closest('[role="menu"]')
  return menu ? document.getElementById(menu.getAttribute('aria-labelledby') ?? '') : active
}

/** Where the focus goes when a dialog closes. One is enough for dialogs that are never open together. */
export function useReturnFocus(orElse: () => void): {
  /** Call it when a dialog is opened, while what opened it still has the focus. */
  opens(): void
  /** What was saved took the opener away, or there is a better place: goes there instead, once. */
  goTo(place: () => void): void
  /** For the dialog's `closeAutoFocus`. */
  onClose(event: Event): void
} {
  let opener: HTMLElement | null = null
  let next: (() => void) | null = null
  return {
    opens() {
      opener = openerNow()
      next = null
    },
    goTo(place) {
      next = place
    },
    onClose(event) {
      event.preventDefault()
      const place = next
      next = null
      void nextTick(() => {
        if (place) place()
        else if (opener?.isConnected) opener.focus()
        else orElse()
      })
    }
  }
}
