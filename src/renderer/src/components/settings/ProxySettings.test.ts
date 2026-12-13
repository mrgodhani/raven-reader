import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { ProxyPrefs } from '@shared/types'
import { initI18n } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
import { useI18nTestReset } from '@/test/i18nSetup'
import { PROXY_MAX_BYPASS, PROXY_MAX_FIELD } from '@shared/proxy'
import ProxySettings from './ProxySettings.vue'

useI18nTestReset()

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
  delete (window as unknown as { api?: unknown }).api
})

async function setup(options: { desktop?: boolean; proxy?: Partial<ProxyPrefs> } = {}) {
  if (options.desktop) {
    ;(window as unknown as { api?: unknown }).api = { proxy: { setPrefs: vi.fn(async () => {}) } }
  }
  setActivePinia(createPinia())
  await useSettingsStore().init(createMemoryBackend({ settings: { proxy: options.proxy ?? {} } }))
  await initI18n(['en'])
  wrapper = mount(ProxySettings, { attachTo: document.body })
  await flushPromises()
  return wrapper
}

const SOCKS_LINE = 'can’t use a SOCKS5 password'
const DESKTOP_LINE = 'need the desktop app'
const MANUAL = { mode: 'manual' as const, host: 'p.example', port: 1080 }

describe('ProxySettings', () => {
  it('says secure storage is missing, and saves nothing, when there is no secret store', async () => {
    const w = await setup({ proxy: { ...MANUAL, username: 'me' } })
    await w.get('#proxy-pass').setValue('hunter2')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.text()).toContain('Secure storage isn’t available here')
    expect(w.text()).not.toContain('Password saved')
  })

  it('says what it covers: feeds, sync, AI, refresh and article media', async () => {
    const w = await setup({ desktop: true })
    const text = w.text()
    for (const word of ['feeds', 'sync accounts', 'AI', 'background refresh', 'images and media']) {
      expect(text).toContain(word)
    }
    expect(text).toContain('isn’t affected')
  })

  it('says proxy settings need the desktop app when there is no bridge (dev:web)', async () => {
    expect((await setup({ desktop: false })).text()).toContain(DESKTOP_LINE)
  })

  it('does not say that when the desktop app is there', async () => {
    expect((await setup({ desktop: true })).text()).not.toContain(DESKTOP_LINE)
  })

  it('warns that images and media can’t use a SOCKS5 password, only when one is set up', async () => {
    expect(
      (await setup({ desktop: true, proxy: { ...MANUAL, protocol: 'socks5' } })).text()
    ).not.toContain(SOCKS_LINE)
    wrapper?.unmount()
    expect(
      (
        await setup({
          desktop: true,
          proxy: { ...MANUAL, protocol: 'socks5', username: 'me' }
        })
      ).text()
    ).toContain(SOCKS_LINE)
    wrapper?.unmount()
    expect(
      (
        await setup({
          desktop: true,
          proxy: { ...MANUAL, protocol: 'socks5', hasPassword: true }
        })
      ).text()
    ).toContain(SOCKS_LINE)
  })

  it('does not warn for an HTTP proxy with a login', async () => {
    const w = await setup({
      desktop: true,
      proxy: { ...MANUAL, username: 'me', hasPassword: true }
    })
    expect(w.text()).not.toContain(SOCKS_LINE)
  })

  it('stops the host, username and bypass fields at the lengths main accepts', async () => {
    const w = await setup({ desktop: true, proxy: MANUAL })
    const limit = (id: string) => w.get(`#${id}`).attributes('maxlength')
    expect(limit('proxy-host')).toBe(String(PROXY_MAX_FIELD))
    expect(limit('proxy-user')).toBe(String(PROXY_MAX_FIELD))
    expect(limit('proxy-bypass')).toBe(String(PROXY_MAX_BYPASS))
  })
})
