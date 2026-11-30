import { describe, expect, it } from 'vitest'
import { defineComponent, h, withDirectives } from 'vue'
import { mount } from '@vue/test-utils'
import { truncTitle } from './truncTitle'

function size(el: Element, scrollWidth: number, clientWidth: number): void {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth })
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth })
}

const Label = defineComponent({
  props: { text: { type: String, required: true } },
  setup: (props) => () => withDirectives(h('span', props.text), [[truncTitle]])
})

describe('truncTitle', () => {
  it('sets the title to the text on hover when the text is cut', async () => {
    const w = mount(Label, { props: { text: 'A very long feed name' } })
    size(w.element, 200, 100)
    await w.trigger('mouseenter')
    expect(w.attributes('title')).toBe('A very long feed name')
  })

  it('leaves no title when the text fits, and removes a stale one', async () => {
    const w = mount(Label, { props: { text: 'Short' } })
    size(w.element, 100, 100)
    await w.trigger('mouseenter')
    expect(w.attributes('title')).toBeUndefined()

    size(w.element, 200, 100)
    await w.trigger('mouseenter')
    expect(w.attributes('title')).toBe('Short')
    size(w.element, 100, 100)
    await w.trigger('mouseenter')
    expect(w.attributes('title')).toBeUndefined()
  })

  it('follows the text after it changes', async () => {
    const w = mount(Label, { props: { text: 'One' } })
    size(w.element, 200, 100)
    await w.setProps({ text: 'Two' })
    await w.trigger('mouseenter')
    expect(w.attributes('title')).toBe('Two')
  })

  it('stops listening when unmounted', () => {
    const w = mount(Label, { props: { text: 'One' } })
    const el = w.element
    size(el, 200, 100)
    w.unmount()
    el.dispatchEvent(new Event('mouseenter'))
    expect(el.getAttribute('title')).toBeNull()
  })
})
