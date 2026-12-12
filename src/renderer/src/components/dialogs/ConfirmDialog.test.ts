import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import ConfirmDialog from './ConfirmDialog.vue'

// The callers (Sidebar, FeedsSettings) keep the pending target in state that
// `@update:open` clears, and their confirm handlers bail out when it is empty.
// So the dialog must report the confirmation before it reports closing.
const Host = defineComponent({
  props: { onRun: { type: Function, required: true } },
  setup(props, { expose }) {
    const pending = ref<string | null>('feed-1')
    function run(): void {
      if (!pending.value) return
      props.onRun(pending.value)
    }
    expose({ pending })
    return () =>
      h(ConfirmDialog, {
        open: Boolean(pending.value),
        title: 'Delete?',
        description: 'Gone.',
        confirmLabel: 'Delete',
        destructive: true,
        'onUpdate:open': (v: boolean) => !v && (pending.value = null),
        onConfirm: run
      })
  }
})

describe('ConfirmDialog', () => {
  it('runs the confirm handler while the pending target still exists, then closes', async () => {
    const onRun = vi.fn()
    const wrapper = mount(Host, { props: { onRun }, attachTo: document.body })
    await nextTick()
    ;(document.querySelector('[data-action="confirm"]') as HTMLElement).click()
    await wrapper.vm.$nextTick()
    expect(onRun).toHaveBeenCalledWith('feed-1')
    expect((wrapper.vm as unknown as { pending: string | null }).pending).toBeNull()
    wrapper.unmount()
  })

  it('does not run the handler on Cancel but still closes', async () => {
    const onRun = vi.fn()
    const wrapper = mount(Host, { props: { onRun }, attachTo: document.body })
    await nextTick()
    const buttons = document.querySelectorAll('[role="alertdialog"] button')
    ;(buttons[0] as HTMLElement).click()
    await wrapper.vm.$nextTick()
    expect(onRun).not.toHaveBeenCalled()
    expect((wrapper.vm as unknown as { pending: string | null }).pending).toBeNull()
    wrapper.unmount()
  })
})
