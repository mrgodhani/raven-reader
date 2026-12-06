import { mount, type VueWrapper } from '@vue/test-utils'
import { Check } from '@lucide/vue'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import {
  Combobox,
  ComboboxAnchor,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger
} from '.'

const FRUIT = ['Apple', 'Banana', 'Cherry']

// reka-ui measures and scrolls; jsdom has neither.
beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.scrollTo = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  Element.prototype.releasePointerCapture = vi.fn()
})

let wrapper: VueWrapper | undefined
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.body.innerHTML = ''
})

function mountBox(onUpdate: (v: unknown) => void = () => {}): VueWrapper {
  const Host = defineComponent({
    components: {
      Combobox,
      ComboboxAnchor,
      ComboboxEmpty,
      ComboboxInput,
      ComboboxItem,
      ComboboxItemIndicator,
      ComboboxList,
      ComboboxTrigger,
      Check
    },
    setup() {
      const value = ref<string | undefined>()
      return {
        value,
        FRUIT,
        update: (v: unknown) => {
          value.value = v as string
          onUpdate(v)
        }
      }
    },
    template: `
      <Combobox :model-value="value" @update:model-value="update">
        <ComboboxAnchor>
          <ComboboxInput placeholder="Pick" />
          <ComboboxTrigger />
        </ComboboxAnchor>
        <ComboboxList>
          <ComboboxEmpty>Nothing</ComboboxEmpty>
          <ComboboxItem v-for="f in FRUIT" :key="f" :value="f">
            {{ f }}
            <ComboboxItemIndicator><Check /></ComboboxItemIndicator>
          </ComboboxItem>
        </ComboboxList>
      </Combobox>`
  })
  wrapper = mount(Host, { attachTo: document.body })
  return wrapper
}

const options = (): string[] =>
  [...document.querySelectorAll('[data-slot="combobox-item"]')].map(
    (o) => o.textContent?.trim() ?? ''
  )

async function type(text: string): Promise<void> {
  const input = document.querySelector('input') as HTMLInputElement
  input.focus()
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  await nextTick()
}

describe('Combobox', () => {
  it('opens its list in a portal on document, not inside the component', async () => {
    const w = mountBox()
    await w.find('input').trigger('focus')
    await w.find('[data-slot="combobox-trigger"]').trigger('click')
    await nextTick()
    expect(options()).toEqual(FRUIT)
    expect(w.element.querySelector('[data-slot="combobox-item"]')).toBeNull()
    expect(document.querySelector('[data-slot="combobox-list"]')).not.toBeNull()
  })

  it('filters as you type, and says so when nothing matches', async () => {
    mountBox()
    await type('an')
    expect(options()).toEqual(['Banana'])
    await type('zzz')
    expect(options()).toEqual([])
    expect(document.body.textContent).toContain('Nothing')
  })

  it('chooses an item by click and reports its value', async () => {
    const seen: unknown[] = []
    const w = mountBox((v) => seen.push(v))
    await w.find('[data-slot="combobox-trigger"]').trigger('click')
    await nextTick()
    const cherry = [...document.querySelectorAll('[data-slot="combobox-item"]')].find((o) =>
      o.textContent?.includes('Cherry')
    ) as HTMLElement
    cherry.click()
    await nextTick()
    expect(seen).toEqual(['Cherry'])
  })

  it('moves through the list with the arrow keys and chooses with Enter', async () => {
    const seen: unknown[] = []
    const w = mountBox((v) => seen.push(v))
    const input = w.find('input')
    await input.trigger('focus')
    await input.trigger('keydown', { key: 'ArrowDown' })
    await nextTick()
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })
    await nextTick()
    expect(seen.length).toBe(1)
    expect(FRUIT).toContain(seen[0])
    expect(seen[0]).not.toBe('Apple')
  })

  it('closes on Escape', async () => {
    const w = mountBox()
    const input = w.find('input')
    await input.trigger('focus')
    await input.trigger('keydown', { key: 'ArrowDown' })
    await nextTick()
    expect(options().length).toBe(3)
    await input.trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(options().length).toBe(0)
  })
})
