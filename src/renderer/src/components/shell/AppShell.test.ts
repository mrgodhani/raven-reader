/* eslint-disable vue/one-component-per-file -- small stubs for the panes */
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
import { useI18nTestReset } from '@/test/i18nSetup'
import AppShell from './AppShell.vue'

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
