import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useLibraryStore } from './library'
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

  it('opens Settings straight to the AI section', () => {
    const ui = useUiStore()
    ui.openSettings('ai')
    expect(ui.view).toBe('settings')
    expect(ui.settingsSection).toBe('ai')
  })

  describe('Catch-up', () => {
    it('openCatchUp shows the briefing in the reader and resets its state', () => {
      const ui = useUiStore()
      ui.view = 'settings'
      ui.selectedId = 'x'
      ui.returnToCatchUp = true
      ui.catchUpScroll = 50
      ui.openCatchUp({ kind: 'all' }, 'k-all')
      expect(ui.view).toBe('reader')
      expect(ui.selectedId).toBeNull()
      expect(ui.catchUp).toEqual({ kind: 'all' })
      expect(ui.catchUpKey).toBe('k-all')
      expect(ui.returnToCatchUp).toBe(false)
      expect(ui.catchUpScroll).toBe(0)
    })

    it('openArticle selects, marks read, and from the briefing keeps it to return to', () => {
      const ui = useUiStore()
      const setRead = vi.spyOn(useLibraryStore(), 'setRead')
      ui.openCatchUp({ kind: 'all' }, 'k-all')
      ui.openArticle('a1', { fromCatchUp: true })
      expect(ui.selectedId).toBe('a1')
      expect(setRead).toHaveBeenCalledWith('a1', true)
      expect(ui.returnToCatchUp).toBe(true)
      expect(ui.catchUp).toEqual({ kind: 'all' })
    })

    it('openArticle from the list clears the briefing', () => {
      const ui = useUiStore()
      ui.openCatchUp({ kind: 'all' }, 'k-all')
      ui.openArticle('a2')
      expect(ui.catchUp).toBeNull()
      expect(ui.catchUpKey).toBeNull()
      expect(ui.returnToCatchUp).toBe(false)
      expect(ui.selectedId).toBe('a2')
    })

    it('backToCatchUp closes the article but keeps the briefing and its scroll', () => {
      const ui = useUiStore()
      ui.openCatchUp({ kind: 'all' }, 'k-all')
      ui.catchUpScroll = 120
      ui.openArticle('a1', { fromCatchUp: true })
      ui.backToCatchUp()
      expect(ui.selectedId).toBeNull()
      expect(ui.returnToCatchUp).toBe(false)
      expect(ui.catchUp).toEqual({ kind: 'all' })
      expect(ui.catchUpScroll).toBe(120)
    })

    it.each([
      ['selectSource', (ui: ReturnType<typeof useUiStore>) => ui.selectSource({ kind: 'today' })],
      ['switchAccount', (ui: ReturnType<typeof useUiStore>) => ui.switchAccount('local')],
      ['openSettings', (ui: ReturnType<typeof useUiStore>) => ui.openSettings()]
    ])('%s clears the briefing', (_name, act) => {
      const ui = useUiStore()
      ui.openCatchUp({ kind: 'all' }, 'k-all')
      ui.returnToCatchUp = true
      act(ui)
      expect(ui.catchUp).toBeNull()
      expect(ui.catchUpKey).toBeNull()
      expect(ui.returnToCatchUp).toBe(false)
    })
  })
})
