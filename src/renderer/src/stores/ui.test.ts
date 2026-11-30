import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useUiStore } from './ui'

beforeEach(() => setActivePinia(createPinia()))

describe('ui store', () => {
  it('no longer keeps full-article state; the fullArticle store owns it', () => {
    expect('fullContent' in useUiStore()).toBe(false)
  })

  it('toggles bionic reading per article', () => {
    const ui = useUiStore()
    ui.toggleBionic('a')
    expect(ui.isBionic('a')).toBe(true)
    expect(ui.isBionic('b')).toBe(false)
    ui.toggleBionic('a')
    expect(ui.isBionic('a')).toBe(false)
  })
})
