import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { RavenApi } from '@shared/types'
import type { UpdatePhase, UpdateStatus } from '@shared/update'
import { resetBridge, setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { useOpmlImportStore } from '@/stores/opmlImport'
import { useSettingsStore } from '@/stores/settings'
import { useUpdateStore } from '@/stores/update'
import { useI18nTestReset } from '@/test/i18nSetup'
import AboutSettings from './AboutSettings.vue'

useI18nTestReset()

const status = (phase: UpdatePhase, over: Partial<UpdateStatus> = {}): UpdateStatus =>
  ({ ...phase, current: '2.0.0', mode: 'auto', kind: 'mac', ...over }) as UpdateStatus

let emit: (s: UpdateStatus) => void = () => {}
let bridge: RavenApi['update'] & Record<string, ReturnType<typeof vi.fn>>

async function mountWith(initial: UpdateStatus): Promise<VueWrapper> {
  bridge = {
    status: vi.fn(async () => initial),
    check: vi.fn(async () => undefined),
    install: vi.fn(async () => undefined),
    setPrefs: vi.fn(async () => undefined),
    openReleasePage: vi.fn(async () => undefined),
    onStatus: vi.fn((cb: (s: UpdateStatus) => void) => {
      emit = cb
      return () => undefined
    })
  } as never
  setBridge({ update: bridge })
  await useUpdateStore().init()
  const wrapper = mount(AboutSettings, { attachTo: document.body })
  await flushPromises()
  return wrapper
}

const text = (w: VueWrapper): string => w.text().replace(/\s+/g, ' ')
const action = (w: VueWrapper, name: string) => w.find(`[data-action="${name}"]`)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend())
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
  resetBridge()
})

describe('AboutSettings', () => {
  it('names the app and its version', async () => {
    const w = await mountWith(status({ phase: 'idle', lastCheckedAt: null }))
    expect(text(w)).toContain('Raven Reader')
    expect(text(w)).toContain('Version 2.0.0')
  })

  it('says it is up to date, when it last checked, and offers a check', async () => {
    const w = await mountWith(status({ phase: 'idle', lastCheckedAt: '2026-12-06T11:48:00Z' }))
    expect(text(w)).toContain('Raven Reader is up to date.')
    expect(text(w)).toContain('Last checked 12 min ago')
    await action(w, 'check-updates').trigger('click')
    expect(bridge.check).toHaveBeenCalled()
  })

  it('says when it has never checked', async () => {
    const w = await mountWith(status({ phase: 'idle', lastCheckedAt: null }))
    expect(text(w)).toContain('Raven Reader hasn’t checked for updates yet.')
    expect(action(w, 'check-updates').exists()).toBe(true)
  })

  it('shows a check in progress with the button disabled', async () => {
    const w = await mountWith(status({ phase: 'checking', lastCheckedAt: null }))
    expect(text(w)).toContain('Checking for updates…')
    expect(action(w, 'check-updates').attributes('disabled')).toBeDefined()
  })

  it('shows download progress, with no action', async () => {
    const w = await mountWith(status({ phase: 'downloading', version: '2.1.0', percent: 42 }))
    expect(text(w)).toContain('Downloading version 2.1.0…')
    const bar = w.find('[role="progressbar"]')
    expect(bar.attributes('aria-valuenow')).toBe('42')
    expect(text(w)).toContain('42%')
    expect(action(w, 'check-updates').exists()).toBe(false)
    expect(action(w, 'restart-to-update').exists()).toBe(false)
  })

  it('offers to restart into a downloaded update', async () => {
    const w = await mountWith(status({ phase: 'ready', version: '2.1.0' }))
    expect(text(w)).toContain('Version 2.1.0 is ready.')
    expect(text(w)).toContain(
      'It installs when you restart Raven Reader, or the next time you quit.'
    )
    await action(w, 'restart-to-update').trigger('click')
    expect(bridge.install).toHaveBeenCalled()
  })

  it('holds off restarting while an OPML import runs, and says why', async () => {
    const w = await mountWith(status({ phase: 'ready', version: '2.1.0' }))
    useOpmlImportStore().phase = 'importing'
    await flushPromises()
    expect(action(w, 'restart-to-update').attributes('disabled')).toBeDefined()
    expect(text(w)).toContain('Restart after the import finishes.')
  })

  it('links a .deb install to the release page instead of updating it', async () => {
    const w = await mountWith(
      status({ phase: 'available', version: '2.1.0' }, { mode: 'notify', kind: 'deb' })
    )
    expect(text(w)).toContain('Version 2.1.0 is available.')
    expect(text(w)).toContain(
      'This copy was installed from a .deb package, so it can’t update itself.'
    )
    await action(w, 'download-update').trigger('click')
    expect(bridge.openReleasePage).toHaveBeenCalled()
    expect(action(w, 'restart-to-update').exists()).toBe(false)
  })

  it('says the same for a snap', async () => {
    const w = await mountWith(
      status({ phase: 'available', version: '2.1.0' }, { mode: 'notify', kind: 'snap' })
    )
    expect(text(w)).toContain(
      'This copy was installed as a snap package, so it can’t update itself.'
    )
  })

  it('reports a failed check in the reader’s words, with a way to try again', async () => {
    const w = await mountWith(
      status({ phase: 'error', error: { code: 'proxy-auth' }, lastCheckedAt: null })
    )
    expect(text(w)).toContain('Couldn’t check for updates.')
    expect(text(w)).toContain('Your proxy refused the sign-in.')
    await action(w, 'check-updates').trigger('click')
    expect(bridge.check).toHaveBeenCalled()
  })

  it('explains that a development build doesn’t check', async () => {
    const w = await mountWith(status({ phase: 'disabled', reason: 'dev' }, { mode: 'none' }))
    expect(text(w)).toContain('Updates are checked only in an installed copy of Raven Reader.')
    expect(action(w, 'check-updates').exists()).toBe(false)
    expect(action(w, 'release-notes').exists()).toBe(false)
  })

  it('says the Microsoft Store keeps a Store install up to date', async () => {
    const w = await mountWith(
      status({ phase: 'disabled', reason: 'dev' }, { mode: 'none', kind: 'store' })
    )
    expect(text(w)).toContain('Version 2.0.0')
    expect(text(w)).toContain('The Microsoft Store keeps Raven Reader up to date.')
    expect(text(w)).not.toContain('Updates are checked only in an installed copy')
    expect(text(w)).not.toContain('Checking asks GitHub')
    // There is nothing to save on a Store install's About page, so no notice at all.
    expect(text(w)).not.toContain('Everything here is saved.')
    expect(action(w, 'check-updates').exists()).toBe(false)
    expect(action(w, 'auto-check').exists()).toBe(false)
    expect(action(w, 'release-notes').exists()).toBe(false)
  })

  it('opens the release notes', async () => {
    const w = await mountWith(status({ phase: 'ready', version: '2.1.0' }))
    await action(w, 'release-notes').trigger('click')
    expect(bridge.openReleasePage).toHaveBeenCalled()
  })

  it('saves the automatic-check switch, and describes what it does for this install', async () => {
    const w = await mountWith(status({ phase: 'idle', lastCheckedAt: null }))
    expect(text(w)).toContain(
      'Raven Reader checks GitHub at launch and every 6 hours, and downloads new versions in the background.'
    )
    await action(w, 'auto-check').trigger('click')
    expect(useSettingsStore().state.updates.autoCheck).toBe(false)
  })

  it('does not promise downloads to an install that can’t update itself', async () => {
    const w = await mountWith(
      status({ phase: 'idle', lastCheckedAt: null }, { mode: 'notify', kind: 'deb' })
    )
    expect(text(w)).toContain('Raven Reader checks GitHub at launch and every 6 hours.')
    expect(text(w)).not.toContain('downloads new versions')
  })

  it('says what a check sends, and what it doesn’t', async () => {
    const w = await mountWith(status({ phase: 'idle', lastCheckedAt: null }))
    expect(text(w)).toContain(
      'Checking asks GitHub for the latest release. Nothing about you or your library is sent.'
    )
  })

  it('follows a status change while open', async () => {
    const w = await mountWith(status({ phase: 'checking', lastCheckedAt: null }))
    emit(status({ phase: 'ready', version: '2.1.0' }))
    await flushPromises()
    expect(text(w)).toContain('Version 2.1.0 is ready.')
  })
})
