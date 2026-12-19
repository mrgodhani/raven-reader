import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SegmentedControl from './SegmentedControl.vue'

const strings = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'fluid', label: 'Fluid' }
]

describe('SegmentedControl', () => {
  it('marks the pressed segment and lifts it', () => {
    const w = mount(SegmentedControl, {
      props: { modelValue: 'fixed', options: strings, label: 'Width' }
    })
    expect(w.attributes('role')).toBe('group')
    expect(w.attributes('aria-label')).toBe('Width')
    const [a, b] = w.findAll('button')
    expect(a.attributes('aria-pressed')).toBe('true')
    expect(a.classes()).toContain('bg-background')
    expect(a.classes()).toContain('dark:bg-accent')
    expect(b.attributes('aria-pressed')).toBe('false')
    expect(b.classes()).not.toContain('bg-background')
  })

  it('emits the other value when it is clicked', async () => {
    const w = mount(SegmentedControl, {
      props: { modelValue: 'fixed', options: strings, label: 'Width' }
    })
    await w.findAll('button')[1].trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([['fluid']])
  })

  it('cannot be deselected by clicking the pressed segment', async () => {
    const w = mount(SegmentedControl, {
      props: { modelValue: 'fixed', options: strings, label: 'Width' }
    })
    await w.findAll('button')[0].trigger('click')
    const events = w.emitted('update:modelValue') ?? []
    expect(events.every((e) => e[0] === 'fixed')).toBe(true)
  })

  it('keeps labels on one line without truncating', () => {
    const w = mount(SegmentedControl, {
      props: { modelValue: 'fixed', options: strings, label: 'Width' }
    })
    for (const b of w.findAll('button')) {
      expect(b.classes()).toContain('whitespace-nowrap')
      expect(b.classes()).not.toContain('truncate')
    }
  })

  it('works with boolean values', async () => {
    const w = mount(SegmentedControl, {
      props: {
        modelValue: true,
        options: [
          { value: true, label: 'Unread' },
          { value: false, label: 'All' }
        ],
        label: 'Show'
      }
    })
    const [a, b] = w.findAll('button')
    expect(a.attributes('aria-pressed')).toBe('true')
    expect(b.attributes('aria-pressed')).toBe('false')
    await b.trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([[false]])
  })

  it('points the group at a visible label when labelledby is given, with no aria-label', () => {
    const w = mount(SegmentedControl, {
      props: { modelValue: 'fixed', options: strings, label: 'Width', labelledby: 'width-heading' }
    })
    expect(w.attributes('aria-labelledby')).toBe('width-heading')
    expect(w.attributes('aria-label')).toBeUndefined()
  })
})
