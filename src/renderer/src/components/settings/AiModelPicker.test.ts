import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import type { AiModel } from '@shared/ai/types'
import { initI18n } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
import { useI18nTestReset } from '@/test/i18nSetup'
import AiModelPicker from './AiModelPicker.vue'

useI18nTestReset()

const MODELS: AiModel[] = [
  { id: 'claude-sonnet-x', name: 'Claude Sonnet X', contextTokens: 200000 },
  { id: 'claude-haiku-x', name: 'Claude Haiku X', contextTokens: 1000000 },
  { id: 'claude-opus-x', name: 'Claude Opus X' }
]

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

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
  await initI18n(['en'])
})

let wrapper: VueWrapper | undefined
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.body.innerHTML = ''
})

function mountPicker(props: Record<string, unknown> = {}): VueWrapper {
  wrapper = mount(AiModelPicker, {
    attachTo: document.body,
    props: {
      models: MODELS,
      phase: 'ready',
      error: null,
      modelValue: null,
      suggested: 'claude-sonnet-x',
      gone: false,
      emptyText: 'Nothing here.',
      ...props
    }
  })
  return wrapper
}

const items = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('[data-slot="combobox-item"]')
]

async function open(w: VueWrapper): Promise<void> {
  await w.find('input').trigger('focus')
  await w.find('[data-slot="combobox-trigger"]').trigger('click')
  await nextTick()
}

async function type(text: string): Promise<void> {
  const input = document.querySelector('input') as HTMLInputElement
  input.focus()
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  await nextTick()
}

describe('AiModelPicker', () => {
  it('lists each model with its id, context size and a Suggested pill on one', async () => {
    const w = mountPicker()
    await open(w)
    expect(items()).toHaveLength(3)
    const first = items()[0].textContent ?? ''
    expect(first).toContain('Claude Sonnet X')
    expect(first).toContain('claude-sonnet-x')
    expect(first).toContain('200K context')
    expect(first).toContain('Suggested')
    expect(items()[1].textContent).not.toContain('Suggested')
    expect(items()[2].textContent).not.toContain('context')
    expect(items()[0].querySelector('[dir="ltr"]')?.textContent).toBe('claude-sonnet-x')
  })

  it('filters by name or id as you type and says when nothing matches', async () => {
    const w = mountPicker()
    await open(w)
    await type('HAIKU')
    expect(items().map((i) => i.textContent)).toHaveLength(1)
    expect(items()[0].textContent).toContain('claude-haiku-x')
    await type('zzz')
    expect(items()).toHaveLength(0)
    expect(document.body.textContent).toContain('No models match “zzz”')
  })

  it('emits the id of the chosen model', async () => {
    const w = mountPicker()
    await open(w)
    items()[1].click()
    await nextTick()
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['claude-haiku-x'])
  })

  it('shows the chosen model by name, or by id before any list is held', () => {
    const named = mountPicker({ modelValue: 'claude-opus-x' })
    expect((named.find('input').element as HTMLInputElement).value).toBe('Claude Opus X')
    named.unmount()
    const bare = mountPicker({ models: [], phase: 'idle', modelValue: 'some-id' })
    expect((bare.find('input').element as HTMLInputElement).value).toBe('some-id')
  })

  it('has a refresh button that asks for a new list, disabled while loading', async () => {
    const w = mountPicker()
    await w.get('[data-action="refresh-models"]').trigger('click')
    expect(w.emitted('refresh')).toHaveLength(1)
    await w.setProps({ phase: 'loading' })
    expect(w.get('[data-action="refresh-models"]').attributes('disabled')).toBeDefined()
    expect(w.text()).toContain('Loading models…')
  })

  it('names a failed list by its code and offers to try again', async () => {
    const w = mountPicker({ models: [], phase: 'failed', error: { code: 'ai-auth' } })
    const failed = w.get('[data-state="models-failed"]')
    expect(failed.text()).toContain('The provider didn’t accept your API key.')
    await failed.get('button').trigger('click')
    expect(w.emitted('refresh')).toHaveLength(1)
  })

  it('says when the chosen model has gone', () => {
    const w = mountPicker({ modelValue: 'old-model', gone: true })
    expect(w.get('[data-state="model-gone"]').text()).toBe('old-model isn’t available any more')
  })

  it('says why the list failed, not that there are no models', async () => {
    const failed = { models: [], phase: 'failed', error: { code: 'ollama-unreachable' } }
    const w = mountPicker(failed)
    await open(w)
    const list = document.querySelector('[data-slot="combobox-list"]')
    expect(list?.textContent).toContain('Raven can’t reach Ollama.')
    expect(document.body.textContent).not.toContain('Nothing here.')
    expect(w.find('[data-state="models-failed"]').exists()).toBe(true)
    await w.setProps({ errorShown: true })
    expect(w.find('[data-state="models-failed"]').exists()).toBe(false)
  })

  it('says what it is told to when there are no models', async () => {
    const w = mountPicker({ models: [] })
    await open(w)
    expect(document.body.textContent).toContain('Nothing here.')
  })
})
