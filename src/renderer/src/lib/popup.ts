// A popup that is closing stays in the DOM with data-state="closed" until its exit animation ends
// (reka's Presence, about 150 to 200 ms), so it no longer owns Esc.
const POPUP_SELECTOR = ['dialog', 'alertdialog', 'menu', 'listbox']
  .map((role) => `[role="${role}"]:not([data-state="closed"])`)
  .join(', ')

/** True while a dialog, menu or listbox is open, so Esc belongs to it and not to the page behind. */
export function isPopupOpen(doc: Document = document): boolean {
  return doc.querySelector(POPUP_SELECTOR) !== null
}
