import { nextTick, shallowRef, watch, type Ref, type WatchSource } from 'vue'

// Keeps the reader's place when the article reflows (Focus on or off, Fixed or Fluid): the block
// at the scroller's top edge before the change is put back at the same offset after it.
//
// The capture runs in a `sync` watcher, inside the setter that changed the trigger, before any
// render job has patched the DOM. A `pre` watcher here would run after a parent's render (lower
// uid) and measure the new layout. The restore waits for the `post` flush and one more tick.
// While a restore is pending, a further change measures nothing: the first measurement is the one
// from before any change, and only the restore queued by the last change runs, after the last layout.
// No smooth scrolling and no timers: the jump has to land in the same frame as the reflow.

/** Blocks whose box is the unit of reading: never stepped into, whatever they contain. */
const LEAF = new Set([
  'P',
  'LI',
  'PRE',
  'FIGURE',
  'TABLE',
  'IMG',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6'
])

/** Inline content: an element whose children are all of these is a leaf. */
const INLINE = new Set([
  'A',
  'ABBR',
  'AUDIO',
  'B',
  'BDI',
  'BDO',
  'BR',
  'BUTTON',
  'CANVAS',
  'CITE',
  'CODE',
  'DATA',
  'DEL',
  'DFN',
  'EM',
  'EMBED',
  'I',
  'IFRAME',
  'IMG',
  'INPUT',
  'INS',
  'KBD',
  'LABEL',
  'MARK',
  'MATH',
  'METER',
  'OBJECT',
  'OUTPUT',
  'PICTURE',
  'PROGRESS',
  'Q',
  'RP',
  'RT',
  'RUBY',
  'S',
  'SAMP',
  'SELECT',
  'SMALL',
  'SPAN',
  'STRONG',
  'SUB',
  'SUP',
  'SVG',
  'TEXTAREA',
  'TIME',
  'U',
  'VAR',
  'VIDEO',
  'WBR'
])

interface Place {
  scroller: HTMLElement
  anchor: Element
  /** The anchor's top, from the scroller's top edge, when it starts at or below the edge. */
  offset: number
  /** How far into the anchor the edge falls, as a share of its height, when it straddles. */
  ratio: number | null
}

function isLeaf(el: Element): boolean {
  if (LEAF.has(el.tagName.toUpperCase())) return true
  const kids = Array.from(el.children)
  return kids.every((kid) => INLINE.has(kid.tagName.toUpperCase()))
}

/**
 * The first visible child that reaches below `edge`, skipping screen-reader-only text. A box with
 * no height (an empty `<a id>` target, a collapsed element) is skipped too: it holds no text to
 * keep in view, and where it lands after the reflow says nothing about where the reader's text went.
 */
function firstBelow(parent: Element, edge: number): Element | null {
  for (const child of Array.from(parent.children)) {
    if (child.classList.contains('sr-only')) continue
    const rect = child.getBoundingClientRect()
    if (rect.height > 0 && rect.bottom > edge) return child
  }
  return null
}

/**
 * The leaf block at or crossing the scroller's top edge. Feeds often wrap the whole body in one
 * `<div>`, and `.article-body` is itself a child of `<article>`: anchoring on either would restore
 * by the whole body's height, and images, code and tables don't reflow in proportion.
 */
function leafAnchor(scroller: HTMLElement, edge: number): Element | null {
  const article = scroller.querySelector('article')
  if (!article) return null
  let el = firstBelow(article, edge)
  while (el && !isLeaf(el)) {
    const next = firstBelow(el, edge)
    if (!next) break
    el = next
  }
  return el
}

function capture(scroller: HTMLElement | null): Place | null {
  if (!scroller || scroller.scrollTop === 0) return null
  const edge = scroller.getBoundingClientRect().top
  const anchor = leafAnchor(scroller, edge)
  if (!anchor) return null
  const rect = anchor.getBoundingClientRect()
  const straddles = rect.top < edge && rect.bottom > edge && rect.height > 0
  return {
    scroller,
    anchor,
    offset: rect.top - edge,
    ratio: straddles ? (edge - rect.top) / rect.height : null
  }
}

function restore(place: Place): void {
  const { scroller, anchor } = place
  if (!anchor.isConnected || !scroller.isConnected) return
  const edge = scroller.getBoundingClientRect().top
  const rect = anchor.getBoundingClientRect()
  const want = place.ratio === null ? place.offset : -place.ratio * rect.height
  const delta = rect.top - edge - want
  if (delta !== 0) scroller.scrollTop += delta
}

/**
 * Keeps the block at the top of `scroller` in place when `trigger` changes and the content
 * reflows. Does nothing for a reader at the very top, without a scroller, or when the block is
 * gone after the change.
 */
export function useKeepPlace(
  scroller: Ref<HTMLElement | null>,
  trigger: WatchSource | WatchSource[]
): void {
  let place: Place | null = null
  /**
   * Counts changes. The restore watches this rather than `trigger`, so it runs even when a change
   * is undone in the same tick (Vue sees no net change in `trigger` and would skip it, leaving a
   * stale place that blocks every later capture), and a restore queued before a later change
   * leaves the place to that change's restore.
   */
  const changes = shallowRef(0)

  watch(
    trigger,
    () => {
      changes.value++
      if (!place) place = capture(scroller.value)
    },
    { flush: 'sync' }
  )

  watch(
    changes,
    async (mine) => {
      await nextTick()
      if (mine !== changes.value) return
      const saved = place
      place = null
      if (saved) restore(saved)
    },
    { flush: 'post' }
  )
}
