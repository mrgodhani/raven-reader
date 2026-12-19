import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryBackend } from '@/lib/persist'
import { useNarrationStore } from '@/stores/narration'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import NarrationPlayer from './NarrationPlayer.vue'

let observed: (() => void) | undefined
class FakeResizeObserver {
  constructor(callback: () => void) {
    observed = callback
  }
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}

const mounted: VueWrapper[] = []

beforeEach(async () => {
  observed = undefined
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  const n = useNarrationStore()
  n.open = true
})

afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function make(): VueWrapper {
  const w = mount(NarrationPlayer, { props: { title: 'Great Post' }, attachTo: document.body })
  mounted.push(w)
  return w
}

/** A narration with audio in: voiced, paused at 12 s of 40. */
function seed(over: Record<string, unknown> = {}): void {
  Object.assign(useNarrationStore(), {
    phase: 'paused',
    meta: { provider: 'gemini', model: 'gemini-2.5-flash-preview-tts', voice: 'Kore' },
    position: 12,
    duration: 40,
    ...over
  })
}

/** jsdom has no layout: the row is `room` wide and its content `need` wide. */
function stub(w: VueWrapper, room: number, need: () => number): void {
  const el = w.find('[data-row]').element as HTMLElement
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => room })
  Object.defineProperty(el, 'scrollWidth', {
    configurable: true,
    get: () => Math.max(need(), room)
  })
}

const play = (w: VueWrapper) => w.find('[data-action="play"]')

describe('NarrationPlayer states', () => {
  it('is a region named Listen', () => {
    const w = make()
    const region = w.find('section')
    expect(region.attributes('role')).toBe('region')
    expect(region.attributes('aria-label')).toBe('Listen')
  })

  it('preparing: spinner on play, "Preparing audio…", inert scrubber', () => {
    useNarrationStore().phase = 'preparing'
    const w = make()
    expect(play(w).find('svg.animate-spin').exists()).toBe(true)
    expect(w.find('[data-label]').text()).toBe('Preparing audio…')
    expect(w.find('[data-scrubber]').attributes('aria-disabled')).toBe('true')
  })

  it('paused: Play glyph, name includes the title, voiced-by label', () => {
    seed()
    const w = make()
    expect(play(w).attributes('aria-label')).toBe('Play Great Post')
    expect(play(w).find('svg.animate-spin').exists()).toBe(false)
    expect(w.find('[data-label]').text()).toMatch(/Voiced by .*Gemini.* · .*gemini-2\.5-flash/)
    expect(w.find('[data-scrubber]').attributes('aria-disabled')).toBeUndefined()
  })

  it('playing: Pause name', () => {
    seed({ phase: 'playing', playing: true })
    expect(play(make()).attributes('aria-label')).toBe('Pause Great Post')
  })

  it('buffering: spinner and preparing label while audio already arrived', () => {
    seed({ phase: 'preparing', playing: true, buffering: true })
    const w = make()
    expect(play(w).find('svg.animate-spin').exists()).toBe(true)
    expect(w.find('[data-label]').text()).toBe('Preparing audio…')
  })

  it('truncated: label gains "first part only"; closing line only once it ended', async () => {
    seed({ truncated: true })
    const w = make()
    expect(w.find('[data-label]').text()).toContain('· first part only')
    expect(w.find('[data-stopped]').exists()).toBe(false)
    useNarrationStore().ended = true
    await nextTick()
    expect(w.find('[data-stopped]').text()).toContain('stopped there')
  })

  it('shows elapsed alone until done, then elapsed / total', async () => {
    seed()
    const w = make()
    expect(w.find('[data-elapsed]').text()).toBe('0:12')
    expect(w.find('[data-elapsed]').classes()).toContain('tabular-nums')
    useNarrationStore().done = true
    await nextTick()
    expect(w.find('[data-elapsed]').text()).toBe('0:12 / 0:40')
  })

  it('ended: shows Play, and pressing it calls togglePlay (restart)', async () => {
    seed({ ended: true, done: true, playing: false })
    const n = useNarrationStore()
    const spy = vi.spyOn(n, 'togglePlay').mockImplementation(() => undefined)
    const w = make()
    expect(play(w).attributes('aria-label')).toBe('Play Great Post')
    await play(w).trigger('click')
    expect(spy).toHaveBeenCalled()
  })
})

describe('NarrationPlayer errors', () => {
  it('shows a coded message with Try again', async () => {
    seed({ phase: 'error', error: { code: 'timeout' } })
    const n = useNarrationStore()
    const retry = vi.spyOn(n, 'retry').mockImplementation(() => undefined)
    const w = make()
    const alert = w.find('[role="alert"]')
    expect(alert.exists()).toBe(true)
    expect(alert.find('svg.text-warning').exists()).toBe(true)
    expect(alert.text()).toContain('Try again')
    expect(alert.text()).not.toContain('timeout')
    await alert.find('[data-action="retry"]').trigger('click')
    expect(retry).toHaveBeenCalled()
  })

  it.each(['ai-auth', 'ai-no-key', 'ai-off', 'speech-unsupported'] as const)(
    'offers Open AI settings for %s',
    async (code) => {
      seed({ phase: 'error', error: { code } })
      const ui = useUiStore()
      const open = vi.spyOn(ui, 'openSettings')
      const w = make()
      expect(w.find('[data-action="retry"]').exists()).toBe(false)
      await w.find('[data-action="open-settings"]').trigger('click')
      expect(open).toHaveBeenCalledWith('ai')
    }
  )

  it('keeps earlier audio working: play reflects playing during an error', () => {
    seed({ phase: 'error', error: { code: 'timeout' }, playing: true })
    const w = make()
    expect(play(w).attributes('aria-label')).toBe('Pause Great Post')
    expect(play(w).find('svg.animate-spin').exists()).toBe(false)
  })
})

describe('NarrationPlayer controls', () => {
  it('sends transport presses to the store', async () => {
    seed()
    const n = useNarrationStore()
    const skip = vi.spyOn(n, 'skip').mockImplementation(() => undefined)
    const cycle = vi.spyOn(n, 'cycleSpeed').mockImplementation(() => undefined)
    const w = make()
    await w.find('[data-action="back"]').trigger('click')
    await w.find('[data-action="forward"]').trigger('click')
    await w.find('[data-action="speed"]').trigger('click')
    expect(skip.mock.calls).toEqual([[-15], [15]])
    expect(cycle).toHaveBeenCalled()
    expect(w.find('[data-action="speed"]').text()).toBe('1×')
  })

  it('has accessible names and buttons in tab order, close last', () => {
    seed()
    const w = make()
    const names = w
      .findAll('button, [role="slider"]')
      .map((b) => b.attributes('aria-label') ?? b.text())
    expect(names).toEqual([
      'Playback position',
      'Back 15 seconds',
      'Play Great Post',
      'Forward 30 seconds',
      'Playback speed 1×',
      'Close player'
    ])
    expect(w.findAll('[tabindex="-1"]')).toHaveLength(0)
  })

  it('keeps the transport and times in a left-to-right group', () => {
    const w = make()
    expect(w.find('[data-transport]').attributes('dir')).toBe('ltr')
    expect(w.find('[data-elapsed]').element.closest('[dir="ltr"]')).not.toBeNull()
    expect(w.find('[data-scrubber]').element.closest('[dir="ltr"]')).not.toBeNull()
  })

  it('does not steal focus on open', () => {
    seed()
    make()
    expect(document.activeElement).toBe(document.body)
  })
})

describe('NarrationPlayer scrubber', () => {
  it('is a slider with value attributes, neutral colours', () => {
    seed()
    const s = make().find('[data-scrubber]')
    expect(s.attributes('role')).toBe('slider')
    expect(s.attributes('aria-valuemin')).toBe('0')
    expect(s.attributes('aria-valuemax')).toBe('40')
    expect(s.attributes('aria-valuenow')).toBe('12')
    expect(s.html()).not.toMatch(/blue|primary/)
    expect(s.find('[data-played]').classes()).toContain('bg-foreground')
  })

  it('moves with arrows, Home and End', async () => {
    seed()
    const n = useNarrationStore()
    const seek = vi.spyOn(n, 'seek').mockImplementation(() => undefined)
    const s = make().find('[data-scrubber]')
    await s.trigger('keydown', { key: 'ArrowRight' })
    await s.trigger('keydown', { key: 'ArrowLeft' })
    await s.trigger('keydown', { key: 'Home' })
    await s.trigger('keydown', { key: 'End' })
    expect(seek.mock.calls).toEqual([[17], [7], [0], [40]])
  })

  it('does nothing while inert', async () => {
    useNarrationStore().phase = 'preparing'
    const n = useNarrationStore()
    const seek = vi.spyOn(n, 'seek').mockImplementation(() => undefined)
    await make().find('[data-scrubber]').trigger('keydown', { key: 'End' })
    expect(seek).not.toHaveBeenCalled()
  })
})

describe('NarrationPlayer announcements and focus', () => {
  it('announces Audio ready once', async () => {
    seed()
    const w = make()
    const status = () => w.find('[role="status"]')
    expect(status().text()).toBe('')
    useNarrationStore().announceReady = true
    await nextTick()
    expect(status().text()).toBe('Audio ready')
    expect(w.findAll('[role="status"]')).toHaveLength(1)
    expect(w.text().match(/Audio ready/g)).toHaveLength(1)
  })

  it('closing returns focus to the Listen button', async () => {
    seed()
    const listen = document.createElement('button')
    listen.setAttribute('data-action', 'listen')
    document.body.appendChild(listen)
    const n = useNarrationStore()
    const close = vi.spyOn(n, 'close').mockImplementation(() => undefined)
    const w = make()
    await w.find('[data-action="close"]').trigger('click')
    await flushPromises()
    expect(close).toHaveBeenCalled()
    expect(document.activeElement).toBe(listen)
  })
})

describe('NarrationPlayer fit tiers', () => {
  async function fitted(room: number, need: (w: VueWrapper) => number): Promise<VueWrapper> {
    seed()
    const w = make()
    stub(w, room, () => need(w))
    observed?.()
    await flushPromises()
    return w
  }

  it('tier 1: everything fits', async () => {
    const w = await fitted(900, () => 600)
    expect(w.find('[data-row] [data-label]').exists()).toBe(true)
    expect(w.find('[data-action="back"]').exists()).toBe(true)
  })

  it('tier 2: the label drops to its own line', async () => {
    const w = await fitted(500, (x) => (x.find('[data-row] [data-label]').exists() ? 700 : 400))
    expect(w.find('[data-row] [data-label]').exists()).toBe(false)
    expect(w.find('[data-label]').exists()).toBe(true)
    expect(w.find('[data-action="back"]').exists()).toBe(true)
  })

  it('tier 3: the 15 s buttons go, play stays', async () => {
    const w = await fitted(300, (x) => (x.find('[data-action="back"]').exists() ? 500 : 250))
    expect(w.find('[data-action="back"]').exists()).toBe(false)
    expect(w.find('[data-action="forward"]').exists()).toBe(false)
    expect(play(w).exists()).toBe(true)
    expect(w.find('[data-elapsed]').exists()).toBe(true)
  })

  it('adds a title to the label only when it is cut, even at the last tier', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.hasAttribute('data-label') ? 50 : 900
    })
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.hasAttribute('data-label') ? 200 : 900
    })
    seed()
    const w = make()
    observed?.()
    await flushPromises()
    vi.restoreAllMocks()
    expect(w.find('[data-label]').attributes('title')).toContain('Voiced by')
  })

  describe('the label spilling past its own cell', () => {
    // The row reports no overflow (the label shrinks inside it) but the label's text is wider than
    // its cell: scrollWidth is the natural width, clientWidth the room it was given.
    const cell = 200
    let natural = 0
    beforeEach(() => {
      const proto = HTMLElement.prototype
      vi.spyOn(proto, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute('data-label') ? cell : 900
      })
      vi.spyOn(proto, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute('data-label') ? natural : 900
      })
    })
    afterEach(() => vi.restoreAllMocks())

    it('drops the label to its own line when its natural width exceeds its cell', async () => {
      natural = 320
      seed({ truncated: true })
      const w = make()
      observed?.()
      await flushPromises()
      expect(w.find('[data-row] [data-label]').exists()).toBe(false)
      expect(w.find('[data-label]').exists()).toBe(true)
      expect(w.find('[data-action="back"]').exists()).toBe(true)
    })

    it('re-chooses the tier when the label text changes', async () => {
      natural = 100
      seed()
      const w = make()
      await flushPromises()
      expect(w.find('[data-row] [data-label]').exists()).toBe(true)
      natural = 320
      Object.assign(useNarrationStore(), { truncated: true })
      await flushPromises()
      expect(w.find('[data-row] [data-label]').exists()).toBe(false)
      expect(w.find('[data-label]').text()).toContain('first part only')
    })
  })
})

describe('NarrationPlayer column', () => {
  const wrapper = (w: VueWrapper) => w.get('[data-row]').element.parentElement as HTMLElement

  it('caps the row when the width is fixed and leaves it open when fluid', async () => {
    seed()
    const w = make()
    expect(wrapper(w).getAttribute('style')).toContain('max-width: calc(68ch + 5rem)')
    useSettingsStore().state.reader.width = 'fluid'
    await nextTick()
    expect(wrapper(w).getAttribute('style')).not.toContain('max-width')
  })

  it('fits the row again when the width changes', async () => {
    seed()
    const w = make()
    await flushPromises()
    const el = w.get('[data-row]').element as HTMLElement
    let reads = 0
    Object.defineProperty(el, 'scrollWidth', {
      configurable: true,
      get: () => {
        reads++
        return 0
      }
    })
    useSettingsStore().state.reader.width = 'fluid'
    await nextTick()
    await flushPromises()
    expect(reads).toBeGreaterThan(0)
  })
})
