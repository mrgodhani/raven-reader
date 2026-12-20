// Reads the room a surface keeps for the window's own buttons (the macOS traffic lights), as the
// page would end up with it, whether the component asks for it with classes or inline styles. The
// component tests compare these effective values, so they hold across a change of mechanism.

type Dir = 'ltr' | 'rtl'

/** Spacing utilities step by 4 px (`ps-20` is 80 px). */
const step = (n: string): string => `${Number(n) * 4}px`

/** A `ps-`/`pe-` utility, optionally behind a `rtl:`/`ltr:` variant. `px-3` is the base, not an inset. */
const INSET_CLASS = /^(?:(rtl|ltr):)?(ps|pe)-(\d+)$/

/**
 * The inline-start and inline-end padding a bar adds to clear the window buttons, in `dir`, or
 * null where it keeps its own padding.
 */
export function inlineInset(el: Element, dir: Dir): { start: string | null; end: string | null } {
  const out: { start: string | null; end: string | null } = { start: null, end: null }
  for (const name of el.classList) {
    const m = INSET_CLASS.exec(name)
    if (!m || (m[1] && m[1] !== dir)) continue
    out[m[2] === 'ps' ? 'start' : 'end'] = step(m[3])
  }
  const style = (el as HTMLElement).style
  if (style.paddingInlineStart) out.start = style.paddingInlineStart
  if (style.paddingInlineEnd) out.end = style.paddingInlineEnd
  return out
}

/**
 * The height of the drag band at the top of `pane` (the sidebar, the Settings navigation), or
 * null when it has none: the band is the pane's first child, a drag region with a set height.
 */
export function bandHeight(pane: Element): string | null {
  const first = pane.firstElementChild as HTMLElement | null
  if (!first?.classList.contains('app-drag')) return null
  const fixed = [...first.classList].map((c) => /^h-\[(\d+px)\]$/.exec(c)?.[1]).find(Boolean)
  return first.style.height || fixed || null
}

/** Every platform × direction × Focus combination the window-controls tests check. */
export const WINDOW_CASES = (['darwin', 'linux', 'win32'] as const).flatMap((platform) =>
  (['ltr', 'rtl'] as const).flatMap((dir) =>
    [false, true].map((focus) => ({ platform, dir, focus }))
  )
)
export type WindowCase = (typeof WINDOW_CASES)[number]
