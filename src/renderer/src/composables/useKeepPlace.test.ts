/* eslint-disable vue/one-component-per-file -- a parent and a child host, to test watcher order */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  defineComponent,
  h,
  nextTick,
  reactive,
  ref,
  type Ref,
  type VNode,
  type WatchSource
} from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { useKeepPlace } from './useKeepPlace'

// jsdom has no layout, so every box is stubbed. A box's top is its position in the content
// (`y`) minus the live scrollTop, below the scroller's top edge at 52px. The phase comes from the
// `data-phase` attribute the parent binds to the trigger, so a box moves only once Vue has
// patched the DOM, as real layout does.

const EDGE = 52

type Box = { y: number; height: number }
type Layout = Record<string, Box>

/** Ten paragraphs inside `.article-body > div`, after a heading. */
function layout(heading: Box, bodyTop: number, pHeight: number, gap: number): Layout {
  const boxes: Layout = { h1: heading }
  for (let i = 0; i < 10; i++)
    boxes[`p${i}`] = { y: bodyTop + i * (pHeight + gap), height: pHeight }
  const bodyBottom = boxes.p9.y + pHeight
  boxes.body = { y: bodyTop, height: bodyBottom - bodyTop }
  boxes.wrap = boxes.body
  boxes.article = { y: 0, height: bodyBottom + 96 }
  return boxes
}

// Narrow: paragraphs are 200px tall with a 20px gap, p2 spans 510–710.
// Wide: paragraphs are 120px tall, p2 spans 340–460, and the heading moves down by 10px.
const LAYOUTS: Record<string, Layout> = {
  narrow: layout({ y: 0, height: 50 }, 70, 200, 20),
  wide: layout({ y: 10, height: 40 }, 60, 120, 20)
}

// An inline box inside each block (`in0`…`in9`) that moves differently from its block: 150px into
// it when narrow, 30px when wide. Anchoring on it instead of the block restores to scrollTop 210,
// not 330, so a test that expects 330 proves the block was the anchor.
for (let i = 0; i < 10; i++) {
  LAYOUTS.narrow[`in${i}`] = { y: LAYOUTS.narrow[`p${i}`].y + 150, height: 20 }
  LAYOUTS.wide[`in${i}`] = { y: LAYOUTS.wide[`p${i}`].y + 30, height: 20 }
}

// A zero-height box between p1 and p2: 5px below the edge at scrollTop 500 when narrow, and at 300
// when wide. Anchoring on it would restore to scrollTop 295.
LAYOUTS.narrow.mark = { y: 505, height: 0 }
LAYOUTS.wide.mark = { y: 300, height: 0 }

let scrollTop = 0
let writes = 0
let rectSpy: ReturnType<typeof vi.spyOn>

function rect(top: number, height: number, width = 600): DOMRect {
  return {
    top,
    bottom: top + height,
    height,
    left: 0,
    right: width,
    width,
    x: 0,
    y: top,
    toJSON: () => ({})
  } as DOMRect
}

beforeEach(() => {
  scrollTop = 0
  writes = 0
  rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element
  ) {
    // A detached element has an empty box, as in a browser.
    if (!this.isConnected) return rect(0, 0, 0)
    if (this.hasAttribute('data-scroller')) return rect(EDGE, 600)
    // A visually hidden span is pinned at the top edge, so it would win if it weren't skipped.
    if (this.classList.contains('sr-only')) return rect(EDGE, 1, 1)
    const phase = this.closest('[data-phase]')?.getAttribute('data-phase') ?? 'narrow'
    const box = LAYOUTS[phase][this.getAttribute('data-box') ?? '']
    if (!box) return rect(0, 0, 0)
    return rect(EDGE + box.y - scrollTop, box.height)
  })
})

afterEach(() => {
  rectSpy.mockRestore()
  document.body.innerHTML = ''
})

/** Gives the scroller a live scrollTop backed by the test's own variable, counting writes. */
function liveScroll(el: HTMLElement): void {
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (v: number) => {
      writes++
      scrollTop = v
    }
  })
}

interface State {
  phase: 'narrow' | 'wide'
  paragraphs: number[]
}

/** The default block: a paragraph of text with a link and emphasis. */
function paragraph(i: number): VNode {
  return h('p', { key: i, id: `p${i}`, 'data-box': `p${i}` }, [
    'Text with ',
    h('a', { href: '#' }, 'a link'),
    ' and ',
    h('em', 'emphasis')
  ])
}

/**
 * ArticleView's real nesting (`article > .article-body > div > p`, with a `.sr-only` span) in a
 * child component, under a parent that owns the phase attribute. The parent has the lower uid, so
 * its render runs before any `pre` watcher in the child: capture has to be `sync` to see the old
 * layout.
 */
function mountHost(
  state: State,
  trigger: (s: State) => WatchSource | WatchSource[],
  options: { withScroller?: boolean; blocks?: (i: number) => VNode | VNode[] } = {}
): { wrapper: VueWrapper; errors: unknown[] } {
  const withScroller = options.withScroller ?? true
  const blocks = options.blocks ?? paragraph
  const Child = defineComponent({
    setup() {
      const scroller: Ref<HTMLElement | null> = ref(null)
      useKeepPlace(scroller, trigger(state))
      return () =>
        withScroller
          ? h('div', { ref: scroller, 'data-scroller': '' }, [
              h('article', { 'data-box': 'article' }, [
                h('span', { class: 'sr-only' }, 'Copied'),
                h('h1', { 'data-box': 'h1' }, 'Title'),
                h('div', { class: 'article-body', 'data-box': 'body' }, [
                  h('div', { 'data-box': 'wrap' }, state.paragraphs.flatMap(blocks))
                ])
              ])
            ])
          : h('div', 'No scroller')
    }
  })
  const Parent = defineComponent({
    setup() {
      return () => h('div', { 'data-phase': state.phase }, [h(Child)])
    }
  })
  const errors: unknown[] = []
  const wrapper = mount(Parent, {
    attachTo: document.body,
    global: { config: { errorHandler: (err) => void errors.push(err) } }
  })
  const scroller = wrapper.find('[data-scroller]')
  if (scroller.exists()) liveScroll(scroller.element as HTMLElement)
  return { wrapper, errors }
}

function newState(): State {
  return reactive({ phase: 'narrow', paragraphs: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] })
}

/** Lets the post watcher run and its own `nextTick` settle. */
async function settle(): Promise<void> {
  await nextTick()
  await nextTick()
  await nextTick()
}

/** The anchor's offset from the scroller's top edge right now. */
function offsetOf(id: string): number {
  return document.getElementById(id)!.getBoundingClientRect().top - EDGE
}

describe('useKeepPlace', () => {
  it('anchors on the paragraph at the top edge, not the body, its wrapper or the sr-only span', async () => {
    const state = newState()
    const { errors } = mountHost(state, (s) => () => s.phase)
    scrollTop = 500
    // Narrow at 500: p1 ends at 490, so p2 is the first block below the edge, 10px down.
    expect(offsetOf('p2')).toBe(10)

    state.phase = 'wide'
    await settle()

    // Wide, p2 starts at 340: back at 10px below the edge needs scrollTop 330. Anchoring on
    // .article-body or the wrapper would restore by the body's ratio (another scrollTop), and
    // on the pinned sr-only span would leave 500.
    expect(scrollTop).toBe(330)
    expect(offsetOf('p2')).toBe(10)
    expect(errors).toEqual([])
  })

  it('puts the anchor back at its original offset after the reflow, both ways', async () => {
    const state = newState()
    mountHost(state, (s) => () => s.phase)
    scrollTop = 500

    state.phase = 'wide'
    await settle()
    expect(offsetOf('p2')).toBe(10)

    state.phase = 'narrow'
    await settle()
    expect(scrollTop).toBe(500)
    expect(offsetOf('p2')).toBe(10)
  })

  it('keeps a straddling block at the same ratio of its new height', async () => {
    const state = newState()
    mountHost(state, (s) => () => s.phase)
    // Narrow at 600: p2 spans 510–710, so the edge is 90px (45%) into it.
    scrollTop = 600
    expect(offsetOf('p2')).toBe(-90)

    state.phase = 'wide'
    await settle()

    // Wide, p2 is 120px tall: 45% is 54px, so its top sits 54px above the edge (scrollTop 394),
    // not at the old -90px (which would be scrollTop 430).
    expect(offsetOf('p2')).toBeCloseTo(-54)
    expect(scrollTop).toBeCloseTo(394)
  })

  it('leaves a reader at the top where they are', async () => {
    const state = newState()
    mountHost(state, (s) => () => s.phase)
    // The heading moves down 10px in the wide layout: anchoring on it would scroll by 10.
    state.phase = 'wide'
    await settle()
    expect(scrollTop).toBe(0)
    expect(writes).toBe(0)
  })

  it('does nothing when the anchor is removed during the reflow', async () => {
    const state = newState()
    const { errors } = mountHost(state, (s) => () => s.phase)
    scrollTop = 500

    state.phase = 'wide'
    state.paragraphs.splice(2, 1)
    await settle()

    expect(document.getElementById('p2')).toBeNull()
    expect(scrollTop).toBe(500)
    expect(writes).toBe(0)
    expect(errors).toEqual([])
  })

  it('is a no-op without a scroller and does not throw', async () => {
    const state = newState()
    const { errors } = mountHost(state, (s) => () => s.phase, { withScroller: false })
    state.phase = 'wide'
    await settle()
    state.phase = 'narrow'
    await settle()
    expect(errors).toEqual([])
    expect(writes).toBe(0)
  })

  it('takes an array of sources and reacts to either', async () => {
    const width = ref<'fixed' | 'fluid'>('fixed')
    const focus = ref(false)
    const state = newState()
    // The layout is wide when exactly one of the two is on.
    const sync = (): void => {
      state.phase = (width.value === 'fluid') !== focus.value ? 'wide' : 'narrow'
    }
    mountHost(state, () => [width, () => focus.value])
    scrollTop = 500

    width.value = 'fluid'
    sync()
    await settle()
    expect(scrollTop).toBe(330)
    expect(offsetOf('p2')).toBe(10)

    focus.value = true
    sync()
    await settle()
    expect(scrollTop).toBe(500)
    expect(offsetOf('p2')).toBe(10)
  })

  it('captures the layout from before the change, not after it', async () => {
    const state = newState()
    const seen: string[] = []
    mountHost(state, (s) => () => s.phase)
    scrollTop = 500
    rectSpy.mockClear()

    state.phase = 'wide'
    // The capture runs inside the setter: it has already measured, and saw the old layout.
    for (const call of rectSpy.mock.contexts as Element[]) {
      seen.push(call.closest('[data-phase]')?.getAttribute('data-phase') ?? '')
    }
    expect(seen.length).toBeGreaterThan(0)
    expect(new Set(seen)).toEqual(new Set(['narrow']))

    await settle()
    // A capture after the patch would measure the wide layout and restore nothing.
    expect(scrollTop).toBe(330)
  })

  it('never animates', async () => {
    const state = newState()
    const { wrapper } = mountHost(state, (s) => () => s.phase)
    const el = wrapper.find('[data-scroller]').element as HTMLElement
    const scrollTo = vi.fn()
    const scrollBy = vi.fn()
    Object.assign(el, { scrollTo, scrollBy })
    scrollTop = 500
    state.phase = 'wide'
    await settle()
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scrollBy).not.toHaveBeenCalled()
    expect(writes).toBe(1)
  })

  it('anchors on a <div> block whose children are all inline, not on the link inside it', async () => {
    const state = newState()
    // Feeds that write `<div>` for paragraphs: each block is `<div>Text <a>link</a> <em>x</em></div>`,
    // and its link has a box of its own that moves differently from the block.
    mountHost(state, (s) => () => s.phase, {
      blocks: (i) =>
        h('div', { key: i, id: `p${i}`, 'data-box': `p${i}` }, [
          'Text ',
          h('a', { href: '#', 'data-box': `in${i}` }, 'link'),
          ' ',
          h('em', 'x')
        ])
    })
    scrollTop = 500

    state.phase = 'wide'
    await settle()

    // The <div>'s own geometry: back 10px below the edge at scrollTop 330. Stepping into the link
    // (an element with children treated as a wrapper) would restore by the link's box, to 210.
    expect(scrollTop).toBe(330)
    expect(offsetOf('p2')).toBe(10)
  })

  it('anchors on a <div> holding <ruby> text, not on the ruby inside it', async () => {
    const state = newState()
    mountHost(state, (s) => () => s.phase, {
      blocks: (i) =>
        h('div', { key: i, id: `p${i}`, 'data-box': `p${i}` }, [
          h('ruby', { 'data-box': `in${i}` }, ['漢', h('rp', '('), h('rt', 'kan'), h('rp', ')')]),
          ' text'
        ])
    })
    scrollTop = 500

    state.phase = 'wide'
    await settle()

    expect(scrollTop).toBe(330)
    expect(offsetOf('p2')).toBe(10)
  })

  it.each([
    'rt',
    'rp',
    'iframe',
    'canvas',
    'select',
    'textarea',
    'output',
    'meter',
    'progress',
    'object',
    'embed'
  ])('treats <%s> as inline content of a block', async (tag) => {
    const state = newState()
    mountHost(state, (s) => () => s.phase, {
      blocks: (i) =>
        h('div', { key: i, id: `p${i}`, 'data-box': `p${i}` }, [
          'Text ',
          h(tag, { 'data-box': `in${i}` }),
          ' more text'
        ])
    })
    scrollTop = 500

    state.phase = 'wide'
    await settle()

    expect(scrollTop).toBe(330)
  })

  it('skips a zero-height element at the top edge', async () => {
    const state = newState()
    // An empty named target (`<a id>`) between p1 and p2, 5px below the edge. A box with no height
    // holds no text to keep in view, and where it lands after the reflow says nothing about where
    // the reader's text went (here it moves up past p2's new top), so p2 must be the anchor.
    mountHost(state, (s) => () => s.phase, {
      blocks: (i) =>
        i === 2
          ? [h('a', { key: 'mark', id: 'mark', 'data-box': 'mark' }), paragraph(i)]
          : paragraph(i)
    })
    scrollTop = 500
    expect(offsetOf('mark')).toBe(5)

    state.phase = 'wide'
    await settle()

    // Anchoring on the zero-height mark would restore to 295.
    expect(scrollTop).toBe(330)
    expect(offsetOf('p2')).toBe(10)
  })

  it('keeps the first pre-change measurement when the trigger changes again before the restore', async () => {
    const width = ref<'fixed' | 'fluid'>('fixed')
    const focus = ref(false)
    const state = newState()
    mountHost(state, () => [width, () => focus.value])
    scrollTop = 500

    width.value = 'fluid'
    state.phase = 'wide'
    // One tick: the DOM is now wide, and the restore is still waiting for its own tick.
    await nextTick()
    // A second change in that window, which leaves the layout wide. Measuring again here would
    // see the wide layout before any restore (p3 straddling the edge) and keep the reader there.
    focus.value = true
    await settle()

    expect(scrollTop).toBe(330)
    expect(offsetOf('p2')).toBe(10)
  })

  it('restores once, after the last layout, when a second change reflows again', async () => {
    const width = ref<'fixed' | 'fluid'>('fixed')
    const focus = ref(false)
    const state = newState()
    const sync = (): void => {
      state.phase = (width.value === 'fluid') !== focus.value ? 'wide' : 'narrow'
    }
    mountHost(state, () => [width, () => focus.value])
    scrollTop = 500

    width.value = 'fluid'
    sync()
    await nextTick()
    // Back to narrow before the first restore has run: restoring against the wide layout would
    // leave scrollTop at 330 with p2 180px down once the narrow layout lands.
    focus.value = true
    sync()
    await settle()

    expect(scrollTop).toBe(500)
    expect(offsetOf('p2')).toBe(10)
    expect(writes).toBe(0)
  })

  it('takes the first measurement when the trigger changes twice in the same tick', async () => {
    const width = ref<'fixed' | 'fluid'>('fixed')
    const focus = ref(false)
    const state = newState()
    mountHost(state, () => [width, () => focus.value])
    scrollTop = 500
    rectSpy.mockClear()

    width.value = 'fluid'
    const firstMeasure = rectSpy.mock.calls.length
    focus.value = true
    // The second change in the same tick measures nothing: a restore is already pending.
    expect(rectSpy.mock.calls.length).toBe(firstMeasure)
    state.phase = 'wide'
    await settle()

    expect(scrollTop).toBe(330)
    expect(offsetOf('p2')).toBe(10)
  })

  it('measures afresh after a change that is undone in the same tick', async () => {
    const width = ref<'fixed' | 'fluid'>('fixed')
    const state = newState()
    mountHost(state, () => [width])
    scrollTop = 500

    // Fluid and back before any flush: the value is unchanged, so Vue sees nothing to flush.
    width.value = 'fluid'
    width.value = 'fixed'
    await settle()
    expect(scrollTop).toBe(500)

    // The reader scrolls on, then really changes the width: the place is measured here (p2 is
    // 90px, 45%, past the edge), not kept from the undone change (p2 10px below the edge).
    scrollTop = 600
    width.value = 'fluid'
    state.phase = 'wide'
    await settle()

    expect(offsetOf('p2')).toBeCloseTo(-54)
    expect(scrollTop).toBeCloseTo(394)
  })
})
