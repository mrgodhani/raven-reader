/* eslint-disable vue/one-component-per-file -- small stubs for the panes */
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import type { Article } from '@shared/types'
import AppShell from '@/components/shell/AppShell.vue'
import ReaderToolbar from '@/components/reader/ReaderToolbar.vue'
import { setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useI18nTestReset } from '@/test/i18nSetup'

vi.mock('vue-sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))

useI18nTestReset()

// AppShell is the host under test; its panes are stubbed (the R8 stubs) so only the Esc wiring runs.
const stub = defineComponent({ render: () => h('div') })
const groupStub = defineComponent({
  emits: ['layout'],
  render() {
    return h('div', { 'data-group': '' }, this.$slots.default?.())
  }
})
const panelStub = defineComponent({
  setup(_, { slots }) {
    return () => h('div', { 'data-panel': '' }, slots.default?.())
  }
})
const handleStub = defineComponent({
  props: { disabled: Boolean },
  emits: ['dragging'],
  render: () => h('div', { 'data-handle': '' })
})

const wrappers: VueWrapper[] = []

function shell(): VueWrapper {
  const w = mount(AppShell, {
    attachTo: document.body,
    global: {
      stubs: {
        ResizablePanelGroup: groupStub,
        ResizablePanel: panelStub,
        ResizableHandle: handleStub,
        Sidebar: stub,
        ArticleList: stub,
        ReaderPane: stub
      }
    }
  })
  wrappers.push(w)
  return w
}

function focusOn(): void {
  const ui = useUiStore()
  ui.selectedId = 'a1'
  if (!ui.focus) ui.toggleFocus()
  expect(ui.focus).toBe(true)
}

function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  document.dispatchEvent(e)
  return e
}

beforeEach(async () => {
  ;(window as unknown as { api: unknown }).api = { platform: 'linux' }
  await useSettingsStore().init(createMemoryBackend())
})

afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('useFocusEscape', () => {
  it('turns Focus off on Esc', () => {
    shell()
    focusOn()
    press('Escape')
    expect(useUiStore().focus).toBe(false)
  })

  it('leaves Focus on while a dialog is in the document', () => {
    shell()
    focusOn()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    press('Escape')
    expect(useUiStore().focus).toBe(true)
  })

  it('turns Focus off when the only dialog is still animating closed', () => {
    shell()
    focusOn()
    const closing = document.createElement('div')
    closing.setAttribute('role', 'dialog')
    closing.setAttribute('data-state', 'closed')
    document.body.appendChild(closing)
    press('Escape')
    expect(useUiStore().focus).toBe(false)
  })

  it('lets Esc close the Aa popover first and turns Focus off on the second Esc', async () => {
    // jsdom has no ResizeObserver, which the Slider uses.
    const none = (): undefined => undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = none
        unobserve = none
        disconnect = none
      }
    )
    setBridge({
      shell: { openExternal: vi.fn(), share: vi.fn().mockResolvedValue('unsupported') },
      store: createMemoryBackend(),
      secrets: { set: vi.fn(), has: vi.fn(), delete: vi.fn() }
    })
    const library = useLibraryStore()
    const backend = await sampleLibraryBackend()
    await library.init(backend)
    const rows = (
      await backend.page({ account: 'local', source: { kind: 'all' }, unreadOnly: false, limit: 1 })
    ).items
    const article = (await library.getArticle(rows[0].id)) as Article

    shell()
    const bar = mount(ReaderToolbar, { props: { article }, attachTo: document.body })
    wrappers.push(bar)
    focusOn()
    await bar.get('button[aria-label="Text and width"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()

    press('Escape')
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(useUiStore().focus).toBe(true)

    press('Escape')
    expect(useUiStore().focus).toBe(false)
  })

  it('changes nothing when Focus is off', () => {
    shell()
    const ui = useUiStore()
    ui.selectedId = 'a1'
    const e = press('Escape')
    expect(ui.focus).toBe(false)
    expect(ui.selectedId).toBe('a1')
    expect(e.defaultPrevented).toBe(false)
  })

  it('ignores other keys and an Esc that ends a composition', () => {
    shell()
    focusOn()
    press('Enter')
    expect(useUiStore().focus).toBe(true)
    press('Escape', { isComposing: true })
    expect(useUiStore().focus).toBe(true)
  })

  it('ignores an Esc another handler already took', () => {
    shell()
    focusOn()
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    e.preventDefault()
    document.dispatchEvent(e)
    expect(useUiStore().focus).toBe(true)
  })

  it('leaves Focus on when the Esc leaves an element’s full screen', () => {
    shell()
    focusOn()
    const video = document.createElement('video')
    document.body.appendChild(video)
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => video })
    try {
      press('Escape')
      expect(useUiStore().focus).toBe(true)
    } finally {
      delete (document as unknown as { fullscreenElement?: Element }).fullscreenElement
    }
    press('Escape')
    expect(useUiStore().focus).toBe(false)
  })

  it('stops listening once AppShell unmounts', () => {
    const w = shell()
    focusOn()
    w.unmount()
    wrappers.splice(wrappers.indexOf(w), 1)
    press('Escape')
    expect(useUiStore().focus).toBe(true)
  })
})
