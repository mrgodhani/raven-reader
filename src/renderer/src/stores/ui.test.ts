import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryBackend } from '@/lib/persist'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'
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

  describe('Focus', () => {
    type Ui = ReturnType<typeof useUiStore>

    function withArticle(): Ui {
      const ui = useUiStore()
      ui.openArticle('A')
      return ui
    }

    it('starts off in a fresh store', () => {
      expect(useUiStore().focus).toBe(false)
    })

    it('toggleFocus turns it on with an article selected, and off again', () => {
      const ui = withArticle()
      expect(ui.canFocus).toBe(true)
      ui.toggleFocus()
      expect(ui.focus).toBe(true)
      ui.toggleFocus()
      expect(ui.focus).toBe(false)
    })

    it('toggleFocus leaves it off with no article selected', () => {
      const ui = useUiStore()
      expect(ui.canFocus).toBe(false)
      ui.toggleFocus()
      expect(ui.focus).toBe(false)
    })

    it('toggleFocus leaves it off in Settings, even with an article selected', () => {
      const ui = withArticle()
      ui.view = 'settings'
      expect(ui.canFocus).toBe(false)
      ui.toggleFocus()
      expect(ui.focus).toBe(false)
    })

    it.each([
      ['backToCatchUp()', (ui: Ui) => ui.backToCatchUp()],
      ['openCatchUp(…)', (ui: Ui) => ui.openCatchUp({ kind: 'all' }, 'k-all')],
      ['openSettings()', (ui: Ui) => ui.openSettings()],
      ['selectSource(…)', (ui: Ui) => ui.selectSource({ kind: 'today' })],
      ['switchAccount(…)', (ui: Ui) => ui.switchAccount('local')],
      [
        'ui.view = settings',
        (ui: Ui) => {
          ui.view = 'settings'
        }
      ],
      [
        'ui.selectedId = null',
        (ui: Ui) => {
          ui.selectedId = null
        }
      ]
    ])('%s turns it off at once', (_name, act) => {
      const ui = withArticle()
      ui.toggleFocus()
      expect(ui.focus).toBe(true)
      act(ui)
      expect(ui.focus).toBe(false)
    })

    it('stays on when another article opens in its place', () => {
      const ui = withArticle()
      ui.toggleFocus()
      ui.openArticle('B')
      expect(ui.selectedId).toBe('B')
      expect(ui.focus).toBe(true)
    })

    it('does not come back on its own after it was turned off', () => {
      const ui = useUiStore()
      ui.openCatchUp({ kind: 'all' }, 'k-all')
      ui.openArticle('A', { fromCatchUp: true })
      ui.toggleFocus()
      expect(ui.focus).toBe(true)
      ui.backToCatchUp()
      expect(ui.focus).toBe(false)
      ui.openArticle('B', { fromCatchUp: true })
      expect(ui.canFocus).toBe(true)
      expect(ui.focus).toBe(false)
    })

    it('is never written to the saved settings', async () => {
      const backend = createMemoryBackend()
      const settings = useSettingsStore()
      await settings.init(backend)
      const ui = withArticle()
      ui.toggleFocus()
      expect(ui.focus).toBe(true)
      settings.state.layout.sidebar = 22
      await nextTick()
      await settings.flush()
      const saved = (await backend.read('settings')) as Record<string, unknown>
      expect(saved).toBeTruthy()
      expect(saved.layout).toMatchObject({ sidebar: 22 })
      expect('focus' in saved).toBe(false)
      expect('focus' in settings.state).toBe(false)
    })
  })
})
