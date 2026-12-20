/* eslint-disable vue/one-component-per-file -- small stubs for the panes */
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, onMounted, onUnmounted } from 'vue'
import { ResizablePanelGroup } from '@/components/ui/resizable'
import { useWindowControlsPaint } from '@/composables/useWindowControlsPaint'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useI18nTestReset } from '@/test/i18nSetup'
import AppShell from './AppShell.vue'

// Which views own the colour of the window's buttons (the real composable still runs).
vi.mock('@/composables/useWindowControlsPaint', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/composables/useWindowControlsPaint')>()
  return { ...real, useWindowControlsPaint: vi.fn(real.useWindowControlsPaint) }
})

useI18nTestReset()

// The panes are not what is under test; the layout handling around them is.
const stub = defineComponent({ render: () => h('div') })
const groupStub = defineComponent({
  emits: ['layout'],
  render() {
    return h('div', { 'data-group': '' }, this.$slots.default?.())
  }
})
const handleStub = defineComponent({
  emits: ['dragging'],
  render: () => h('div', { 'data-handle': '' })
})

function shell() {
  return mount(AppShell, {
    global: {
      stubs: {
        ResizablePanelGroup: groupStub,
        ResizablePanel: stub,
        ResizableHandle: handleStub,
        Sidebar: stub,
        ArticleList: stub,
        ReaderPane: stub
      }
    }
  })
}

beforeEach(async () => {
  await useSettingsStore().init(createMemoryBackend())
})

describe('AppShell and the window buttons', () => {
  it('owns their colour while the reader is on screen', () => {
    vi.mocked(useWindowControlsPaint).mockClear()
    shell()
    expect(useWindowControlsPaint).toHaveBeenCalledTimes(1)
  })
})

describe('AppShell pane layout', () => {
  it('keeps settings untouched on each tick of a drag and saves the final sizes once it ends', async () => {
    const settings = useSettingsStore()
    const before = { ...settings.state.layout }
    const w = shell()
    const group = w.findComponent(groupStub)
    const handle = w.findAllComponents(handleStub)[0]
    handle.vm.$emit('dragging', true)
    group.vm.$emit('layout', [20, 31, 49])
    group.vm.$emit('layout', [21, 33, 46])
    expect(settings.state.layout).toEqual(before)
    handle.vm.$emit('dragging', false)
    expect(settings.state.layout).toEqual({ sidebar: 21, list: 33 })
  })

  it('saves a keyboard resize straight away, since no drag is open', () => {
    const settings = useSettingsStore()
    const w = shell()
    w.findComponent(groupStub).vm.$emit('layout', [19.04, 30.06, 50])
    expect(settings.state.layout).toEqual({ sidebar: 19, list: 30.1 })
  })

  it('marks the shell as resizing only while a handle is dragged', async () => {
    const w = shell()
    const root = () => w.get('[data-group]')
    expect(root().attributes('data-resizing')).toBeUndefined()
    w.findAllComponents(handleStub)[1].vm.$emit('dragging', true)
    await w.vm.$nextTick()
    expect(root().attributes('data-resizing')).toBe('true')
    w.findAllComponents(handleStub)[1].vm.$emit('dragging', false)
    await w.vm.$nextTick()
    expect(root().attributes('data-resizing')).toBeUndefined()
  })
})

// Focus hides the sidebar, the list and both handles with `v-show` and nothing else: no panel prop
// changes, so reka never re-lays out the group and every pane instance survives (plan decision 1).
// These stubs render their slot, take `disabled`, and count mounts so a remount would show.
const panelStub = defineComponent({
  setup(_, { slots }) {
    return () => h('div', { 'data-panel': '' }, slots.default?.())
  }
})
const focusHandleStub = defineComponent({
  props: { disabled: Boolean },
  emits: ['dragging'],
  render: () => h('div', { 'data-handle': '' })
})

function counted(name: string) {
  const counts = { mounts: 0, unmounts: 0 }
  const component = defineComponent({
    name,
    setup() {
      onMounted(() => counts.mounts++)
      onUnmounted(() => counts.unmounts++)
      return () => h('div', { [`data-${name.toLowerCase()}`]: '' })
    }
  })
  return { component, counts }
}

describe('AppShell in Focus', () => {
  let sidebar: ReturnType<typeof counted>
  let articleList: ReturnType<typeof counted>
  let reader: ReturnType<typeof counted>
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    sidebar = counted('SidebarStub')
    articleList = counted('ListStub')
    reader = counted('ReaderStub')
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  function focusShell(): VueWrapper {
    wrapper = mount(AppShell, {
      attachTo: document.body,
      global: {
        stubs: {
          ResizablePanelGroup: groupStub,
          ResizablePanel: panelStub,
          ResizableHandle: focusHandleStub,
          Sidebar: sidebar.component,
          ArticleList: articleList.component,
          ReaderPane: reader.component
        }
      }
    })
    return wrapper
  }

  async function setFocus(on: boolean): Promise<void> {
    const ui = useUiStore()
    ui.selectedId = 'a1'
    if (ui.focus !== on) ui.toggleFocus()
    expect(ui.focus).toBe(on)
    await nextTick()
  }

  it('hides the sidebar, the list and both handles, and disables the handles', async () => {
    const w = focusShell()
    await setFocus(true)
    const panels = w.findAll('[data-panel]')
    expect(panels).toHaveLength(3)
    expect(panels[0].isVisible()).toBe(false)
    expect(panels[1].isVisible()).toBe(false)
    expect(panels[2].isVisible()).toBe(true)
    const handles = w.findAllComponents(focusHandleStub)
    expect(handles).toHaveLength(2)
    for (const handle of handles) {
      expect(handle.isVisible()).toBe(false)
      expect(handle.props('disabled')).toBe(true)
    }
  })

  it('shows everything again afterwards without remounting a pane', async () => {
    const w = focusShell()
    const readerBefore = w.findComponent(reader.component).vm
    await setFocus(true)
    await setFocus(false)
    const panels = w.findAll('[data-panel]')
    expect(panels.map((p) => p.isVisible())).toEqual([true, true, true])
    for (const handle of w.findAllComponents(focusHandleStub)) {
      expect(handle.isVisible()).toBe(true)
      expect(handle.props('disabled')).toBe(false)
    }
    expect(reader.counts).toEqual({ mounts: 1, unmounts: 0 })
    expect(w.findComponent(reader.component).vm).toBe(readerBefore)
    expect(sidebar.counts).toEqual({ mounts: 1, unmounts: 0 })
    expect(articleList.counts).toEqual({ mounts: 1, unmounts: 0 })
  })

  it('never writes pane widths while Focus is on', async () => {
    const settings = useSettingsStore()
    const w = focusShell()
    const before = JSON.stringify(settings.state.layout)
    await setFocus(true)
    const group = w.findComponent(groupStub)
    group.vm.$emit('layout', [0, 0, 100])
    group.vm.$emit('layout', [100])
    // Widths that would pass `commitLayout`'s own check: only the Focus guard stops these.
    group.vm.$emit('layout', [12, 34, 54])
    expect(JSON.stringify(settings.state.layout)).toBe(before)
    await setFocus(false)
    expect(JSON.stringify(settings.state.layout)).toBe(before)
  })

  it('does not let a drag that ends during Focus save the widths it saw before', async () => {
    const settings = useSettingsStore()
    const w = focusShell()
    const before = JSON.stringify(settings.state.layout)
    await setFocus(true)
    const handle = w.findAllComponents(focusHandleStub)[0]
    handle.vm.$emit('dragging', true)
    w.findComponent(groupStub).vm.$emit('layout', [22, 33, 45])
    handle.vm.$emit('dragging', false)
    expect(JSON.stringify(settings.state.layout)).toBe(before)
  })

  it('still saves a drag after Focus is off again', async () => {
    const settings = useSettingsStore()
    const w = focusShell()
    await setFocus(true)
    await setFocus(false)
    const group = w.findComponent(groupStub)
    const handle = w.findAllComponents(focusHandleStub)[1]
    handle.vm.$emit('dragging', true)
    group.vm.$emit('layout', [20, 31, 49])
    group.vm.$emit('layout', [21, 33, 46])
    handle.vm.$emit('dragging', false)
    expect(settings.state.layout).toEqual({ sidebar: 21, list: 33 })
  })
})

describe('AppShell in Focus with the real splitter', () => {
  it('emits no layout across a Focus round trip and leaves the layout setting alone', async () => {
    const settings = useSettingsStore()
    const ui = useUiStore()
    const w = mount(AppShell, {
      attachTo: document.body,
      global: { stubs: { Sidebar: stub, ArticleList: stub, ReaderPane: stub } }
    })
    await flushPromises()
    const group = w.findComponent(ResizablePanelGroup)
    const emitted = () => group.emitted('layout')?.length ?? 0
    const layoutsBefore = emitted()
    // reka reports its layout once on mount, so the listener is really wired.
    expect(layoutsBefore).toBeGreaterThan(0)
    const before = JSON.stringify(settings.state.layout)

    ui.selectedId = 'a1'
    ui.toggleFocus()
    expect(ui.focus).toBe(true)
    await flushPromises()
    const panels = w.findAll('[data-slot="resizable-panel"]')
    expect(panels.map((p) => p.isVisible())).toEqual([false, false, true])
    ui.toggleFocus()
    await flushPromises()
    expect(panels.map((p) => p.isVisible())).toEqual([true, true, true])

    expect(emitted()).toBe(layoutsBefore)
    expect(JSON.stringify(settings.state.layout)).toBe(before)
    w.unmount()
  })
})
