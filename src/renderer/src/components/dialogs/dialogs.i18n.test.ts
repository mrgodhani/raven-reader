import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchResult } from '@shared/types'
import { setSessionLanguage } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useI18nTestReset } from '@/test/i18nSetup'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import AddFeedDialog from './AddFeedDialog.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import EditFeedDialog from './EditFeedDialog.vue'
import FolderDialog from './FolderDialog.vue'

useI18nTestReset()

const fetchText = vi.fn(async (url: string): Promise<FetchResult> => ({
  ok: true,
  status: 200,
  url,
  contentType: 'text/html',
  body: '<html><head><title>Plain</title></head></html>'
}))

beforeEach(async () => {
  ;(window as unknown as { api: unknown }).api = { platform: 'darwin', fetchText }
  await useSettingsStore().init(createMemoryBackend())
  await useLibraryStore().init(await sampleLibraryBackend())
  document.body.innerHTML = ''
})

const text = (): string => document.body.textContent ?? ''

describe('the dialogs in a pseudo-language', () => {
  it('brackets every word of the folder dialog, new and rename', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(FolderDialog, { props: { open: true }, attachTo: document.body })
    await flushPromises()
    for (const english of ['New folder', 'Group feeds', 'Cancel', 'Create folder'])
      expect(text()).not.toContain(english)
    expect(text()).toContain('[')
    expect(document.querySelector('input')?.getAttribute('placeholder')).toMatch(/^\[/)
    w.unmount()
  })

  it('translates the folder name problems', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(FolderDialog, { props: { open: true }, attachTo: document.body })
    await flushPromises()
    document.querySelector('form')!.dispatchEvent(new Event('submit'))
    await flushPromises()
    const alert = document.querySelector('#folder-error')?.textContent ?? ''
    expect(alert).toMatch(/^\s*\[/)
    expect(alert).not.toContain('Give the folder')
    w.unmount()
  })

  it('brackets the edit feed dialog and keeps the address field left to right', async () => {
    await setSessionLanguage('en-XA')
    const feed = useLibraryStore().lib.feeds[0]
    const w = mount(EditFeedDialog, {
      props: { open: true, feedId: feed.id },
      attachTo: document.body
    })
    await flushPromises()
    for (const english of ['Edit feed', 'Feed address', 'Save changes', 'Cancel'])
      expect(text()).not.toContain(english)
    expect(document.querySelector('#edit-url')?.getAttribute('dir')).toBe('ltr')
    w.unmount()
  })

  it('brackets the confirm dialog’s own Cancel button', async () => {
    await setSessionLanguage('en-XA')
    const w = mount(ConfirmDialog, {
      props: { open: true, title: 'X', description: 'Y', confirmLabel: 'Z' },
      attachTo: document.body
    })
    await flushPromises()
    expect(text()).not.toContain('Cancel')
    expect(text()).toContain('X')
    w.unmount()
  })

  it('has no English left in Add feed, either step', async () => {
    await setSessionLanguage('en-XA')
    useUiStore().addFeedOpen = true
    const w = mount(AddFeedDialog, { attachTo: document.body })
    await flushPromises()
    for (const english of ['Add a feed', 'Paste a site', 'Find feeds'])
      expect(text()).not.toContain(english)
    expect(document.querySelector('#feed-url')?.getAttribute('dir')).toBe('ltr')
    // a site with no feeds: the error and its hint are translated, the host is not
    const input = document.querySelector<HTMLInputElement>('#feed-url')!
    input.value = 'plain.example'
    input.dispatchEvent(new Event('input'))
    await flushPromises()
    document.querySelector('[data-step="address"]')!.dispatchEvent(new Event('submit'))
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull())
    const alert = document.querySelector('[role="alert"]')!.textContent ?? ''
    expect(alert).toContain('plain.example')
    expect(alert).not.toContain('No feeds found')
    expect(alert).not.toContain('paste that instead')
    w.unmount()
  })
})
