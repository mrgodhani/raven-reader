// The window's own buttons, as both processes need them. No Electron or DOM imports.

/**
 * The height Windows' caption buttons take: the reader toolbar's and Catch up's `h-[52px]` less
 * the 1 px `border-b` inside it, so the bar's hairline runs on under the buttons instead of
 * stopping there. Main gives it to the first frame's overlay, the renderer sends it with each
 * colour, and Windows reports it back as `env(titlebar-area-height)`, which sizes the bands.
 */
export const CAPTION_BUTTONS_HEIGHT = 51
