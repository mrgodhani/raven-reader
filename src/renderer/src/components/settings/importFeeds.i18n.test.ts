import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setSessionLanguage } from '@/composables/useI18n'
import { setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useI18nTestReset } from '@/test/i18nSetup'
import { useLibraryStore } from '@/stores/library'
import { useOpmlImportStore } from '@/stores/opmlImport'
import { useSettingsStore } from '@/stores/settings'
import FeedsSettings from './FeedsSettings.vue'
import ImportExportSettings from './ImportExportSettings.vue'

useI18nTestReset()

const OPML = `<?xml version="1.0"?><opml version="2.0"><body>
  <outline text="Cooking">
    <outline type="rss" text="Slow Kitchen" xmlUrl="https://slowkitchen.example/feed"/>
  </outline>
  <outline type="rss" text="Bad" xmlUrl="ftp://bad.example/feed"/>
</body></opml>`

beforeEach(async () => {
  ;(window as unknown as { api: unknown }).api = { platform: 'darwin' }
  setBridge({
    net: { fetchText: vi.fn() },
    opml: {
      open: vi.fn(async () => ({ ok: true as const, name: 'feedly.opml', text: OPML })),
      save: vi.fn(),
      showSaved: vi.fn()
    }
  })
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
  document.body.innerHTML = ''
})

function noEnglish(text: string, words: string[]): void {
  for (const word of words) expect(text, word).not.toContain(word)
}

describe('Settings feeds and import in a pseudo-language', () => {
  it('brackets the feeds page, the table and the folder list', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(FeedsSettings, { attachTo: document.body })
    await flushPromises()
    noEnglish(w.text(), ['Select several', 'All folders', 'Unread', 'Status', 'Rename', 'Delete'])
    expect(w.get('input[type="search"]').attributes('aria-label')).toMatch(/^\[/)
    expect(w.get('input[type="search"]').attributes('placeholder')).toMatch(/^\[/)
    await w.get('[data-action="select-all"]').trigger('click')
    await flushPromises()
    const bar = w.get('[data-bulk-bar]')
    noEnglish(bar.text(), ['selected', 'Move to', 'Export', 'Delete'])
    w.unmount()
  })

  it('brackets the import page, the preview, and the load errors', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(ImportExportSettings, { attachTo: document.body })
    await flushPromises()
    noEnglish(w.text(), ['Drop an OPML', 'Choose file', 'Export to OPML', 'Choose folders'])
    await w.get('[data-action="choose-opml"]').trigger('click')
    await flushPromises()
    noEnglish(w.text(), ['Choose a different file', 'new', 'can’t be imported', 'Import 1 feed'])
    expect(w.text()).toContain('Slow Kitchen')
    expect(w.text()).toContain('Cooking')
    w.unmount()
  })

  it('shows an import error in the current language, even after it switches', async () => {
    const importer = useOpmlImportStore()
    importer.load('notes.txt', 'plain text')
    const w = mount(ImportExportSettings, { attachTo: document.body })
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toContain('notes.txt')
    await setSessionLanguage('en-XA')
    await flushPromises()
    expect(w.get('[role="alert"]').text()).not.toContain('isn’t an OPML file')
    w.unmount()
  })
})
