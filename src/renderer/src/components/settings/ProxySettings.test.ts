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

async function setup(
  options: { desktop?: boolean; proxy?: Partial<ProxyPrefs>; api?: Record<string, unknown> } = {}
) {
  if (options.desktop || options.api) {
    ;(window as unknown as { api?: unknown }).api = {
      proxy: { setPrefs: vi.fn(async () => {}) },
      ...options.api
    }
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
    expect(w.text()).not.toContain('Proxy password saved')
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

  describe('the saved password belongs to the proxy it was saved for', () => {
    function secretsApi() {
      const order: string[] = []
      const secrets = {
        set: vi.fn(async () => (order.push('secret'), { ok: true as const })),
        has: vi.fn(async () => true),
        delete: vi.fn(async () => void order.push('delete'))
      }
      const setPrefs = vi.fn(async () => void order.push('prefs'))
      return { order, secrets, setPrefs, api: { secrets, proxy: { setPrefs } } }
    }

    it('sends main the current proxy settings before it saves the password', async () => {
      const { order, secrets, setPrefs, api } = secretsApi()
      const w = await setup({ api, proxy: { ...MANUAL, username: 'me' } })
      setPrefs.mockClear()
      order.length = 0
      await w.get('#proxy-host').setValue('new.example')
      await flushPromises()
      await w.get('#proxy-pass').setValue('hunter2')
      order.length = 0
      await w.get('form').trigger('submit')
      await flushPromises()
      expect(order).toEqual(['prefs', 'secret'])
      expect(setPrefs).toHaveBeenLastCalledWith(expect.objectContaining({ host: 'new.example' }))
      expect(secrets.set).toHaveBeenCalledWith('proxy.password', 'hunter2')
      expect(useSettingsStore().state.proxy.hasPassword).toBe(true)
    })

    // Main keeps a password only for a usable proxy, so Save waits for a valid host and port.
    it('offers Save only once the host and port are valid', async () => {
      const { secrets, api } = secretsApi()
      const w = await setup({ api, proxy: { ...MANUAL, host: '' } })
      await w.get('#proxy-pass').setValue('hunter2')
      expect(w.get('form button[type="submit"]').attributes('disabled')).toBeDefined()
      await w.get('form').trigger('submit')
      await flushPromises()
      expect(secrets.set).not.toHaveBeenCalled()
      await w.get('#proxy-host').setValue('p.example')
      await flushPromises()
      expect(w.get('form button[type="submit"]').attributes('disabled')).toBeUndefined()
    })

    it('saves nothing, and says so, when main could not be sent the settings', async () => {
      const { secrets, setPrefs, api } = secretsApi()
      const w = await setup({ api, proxy: MANUAL })
      setPrefs.mockRejectedValue(new Error('down'))
      await w.get('#proxy-pass').setValue('hunter2')
      await w.get('form').trigger('submit')
      await flushPromises()
      expect(secrets.set).not.toHaveBeenCalled()
      expect(w.find('[role=alert]').exists()).toBe(true)
      expect(w.text()).not.toContain('Proxy password saved')
    })

    const saved = { ...MANUAL, hasPassword: true }

    it.each([
      ['host', '#proxy-host', 'other.example'],
      ['port', '#proxy-port', '3128']
    ])('removes the saved password when the %s changes', async (_name, selector, value) => {
      const { secrets, api } = secretsApi()
      const w = await setup({ api, proxy: saved })
      await w.get(selector).setValue(value)
      await w.get(selector).trigger('blur') // the port is committed on blur
      await flushPromises()
      expect(secrets.delete).toHaveBeenCalledWith('proxy.password')
      expect(useSettingsStore().state.proxy.hasPassword).toBe(false)
      expect(w.find('#proxy-pass').exists()).toBe(true)
    })

    it('removes it when the protocol changes', async () => {
      const { secrets, api } = secretsApi()
      await setup({ api, proxy: saved })
      useSettingsStore().state.proxy.protocol = 'socks5'
      await flushPromises()
      expect(secrets.delete).toHaveBeenCalledWith('proxy.password')
      expect(useSettingsStore().state.proxy.hasPassword).toBe(false)
    })

    it('leaves it alone on mount, on a mode change, and when the value is set back', async () => {
      const { secrets, api } = secretsApi()
      const w = await setup({ api, proxy: saved })
      expect(secrets.delete).not.toHaveBeenCalled()
      const state = useSettingsStore().state.proxy
      state.mode = 'system'
      await flushPromises()
      state.mode = 'manual'
      await flushPromises()
      await w.get('#proxy-host').setValue('p.example')
      await flushPromises()
      expect(secrets.delete).not.toHaveBeenCalled()
      expect(state.hasPassword).toBe(true)
    })

    it('does nothing about a password when none is saved', async () => {
      const { secrets, api } = secretsApi()
      const w = await setup({ api, proxy: MANUAL })
      await w.get('#proxy-host').setValue('other.example')
      await flushPromises()
      expect(secrets.delete).not.toHaveBeenCalled()
    })
  })
})
