import { createPinia, setActivePinia } from 'pinia'
import { ConfigProvider } from 'reka-ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, type VNode } from 'vue'
import { mount } from '@vue/test-utils'
import { catalogLoaders } from '@shared/i18n/catalogs'
import type { Catalog } from '@shared/i18n/catalogs'
import type { UiLocale } from '@shared/i18n/pseudo'
import ar from '@shared/i18n/catalogs/ar.json'
import de from '@shared/i18n/catalogs/de.json'
import type { MessageKey } from '@shared/i18n/translate'
import { setBridge } from '@/lib/bridge/port'
import { createMemoryBackend } from '@/lib/persist'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import * as backend from '@/lib/backend'
import { initI18n, resetI18nForTests, setSessionLanguage, useI18n } from './useI18n'

vi.mock('@shared/i18n/catalogs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/i18n/catalogs')>()
  return { ...actual, catalogLoaders: { ...actual.catalogLoaders } }
})

const realLoaders = { ...catalogLoaders }
const html = document.documentElement

async function start(
  language: 'system' | UiLocale,
  preferred: readonly string[] = ['en']
): Promise<ReturnType<typeof useSettingsStore>> {
  const settings = useSettingsStore()
  await settings.init(createMemoryBackend({ settings: { language } }))
  await initI18n(preferred)
  return settings
}

/** Installs the language bridge; returns the `set` fake, which records each reported code. */
function languageBridge(set: (code: string) => Promise<void> = async () => undefined) {
  const send = vi.fn(set)
  setBridge({ language: { preferred: async () => ['en'], set: send } })
  return send
}

beforeEach(() => {
  setActivePinia(createPinia())
  resetI18nForTests()
})

afterEach(() => {
  Object.assign(catalogLoaders, realLoaders)
  vi.restoreAllMocks()
})

describe('resolving the language', () => {
  it('follows the first supported OS language on System', async () => {
    await start('system', ['de-AT', 'en'])
    const { uiLocale, t } = useI18n()
    expect(uiLocale.value).toBe('de')
    expect(t('list.markAllRead')).toBe('Alle als gelesen markieren')
  })

  it('falls back to English when no OS language is supported', async () => {
    await start('system', ['ko'])
    const { uiLocale, t } = useI18n()
    expect(uiLocale.value).toBe('en')
    expect(t('list.markAllRead')).toBe('Mark all as read')
  })

  it('uses an explicit language whatever the OS prefers', async () => {
    await start('de', ['ja'])
    expect(useI18n().uiLocale.value).toBe('de')
  })

  it('exposes the raw setting as language', async () => {
    const settings = await start('system')
    const { language } = useI18n()
    expect(language.value).toBe('system')
    settings.state.language = 'fr'
    await nextTick()
    expect(language.value).toBe('fr')
  })

  it('takes System from the backend list when none is passed', async () => {
    vi.spyOn(backend, 'preferredLanguages').mockResolvedValue(['de-AT', 'en'])
    const settings = useSettingsStore()
    await settings.init(createMemoryBackend({ settings: { language: 'system' } }))
    await initI18n()
    expect(useI18n().uiLocale.value).toBe('de')
  })

  it('reads the list once and reuses it for later switches', async () => {
    const read = vi.spyOn(backend, 'preferredLanguages').mockResolvedValue(['de-AT', 'en'])
    const settings = useSettingsStore()
    await settings.init(createMemoryBackend({ settings: { language: 'fr' } }))
    await initI18n()
    settings.state.language = 'system'
    await vi.waitFor(() => expect(html.lang).toBe('de'))
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('uses the browser list when the bridge fails (the wrapper falls back)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['fr-CA', 'en'])
    setBridge({
      language: {
        preferred: async () => {
          throw new Error('ipc down')
        },
        set: async () => undefined
      }
    })
    const settings = useSettingsStore()
    await settings.init(createMemoryBackend({ settings: { language: 'system' } }))
    await initI18n()
    expect(useI18n().uiLocale.value).toBe('fr')
  })
})

describe('<html lang dir>', () => {
  it.each([
    ['en', 'en', 'ltr'],
    ['de', 'de', 'ltr'],
    ['ar', 'ar', 'rtl'],
    ['zh-TW', 'zh-TW', 'ltr']
  ] as const)('is set for %s', async (language, lang, dir) => {
    await start(language)
    expect(html.lang).toBe(lang)
    expect(html.dir).toBe(dir)
    expect(useI18n().dir.value).toBe(dir)
  })
})

describe('formatting', () => {
  it('follows the formatting locale', async () => {
    await start('ar', ['ar-EG'])
    const { format, locale } = useI18n()
    expect(locale.value).toBe('ar-EG')
    expect(format.value.number(123)).toBe(new Intl.NumberFormat('ar-EG').format(123))
    expect(format.value.number(123)).not.toBe('123')
  })
})

describe('switching', () => {
  it('changes t and <html> together', async () => {
    const settings = await start('en')
    const { t } = useI18n()
    expect(t('list.markAllRead')).toBe('Mark all as read')

    settings.state.language = 'ar'
    await vi.waitFor(() => expect(html.lang).toBe('ar'))
    expect(html.dir).toBe('rtl')
    expect(t('list.markAllRead')).not.toBe('Mark all as read')

    settings.state.language = 'de'
    await vi.waitFor(() => expect(html.lang).toBe('de'))
    expect(html.dir).toBe('ltr')
    expect(t('list.markAllRead')).toBe('Alle als gelesen markieren')
  })

  it('keeps the old language until the new catalog has loaded', async () => {
    const settings = await start('en')
    let release: (c: Catalog) => void = () => {}
    catalogLoaders.de = () => new Promise<Catalog>((resolve) => (release = resolve))
    settings.state.language = 'de'
    await nextTick()
    expect(html.lang).toBe('en')
    expect(useI18n().t('list.markAllRead')).toBe('Mark all as read')
    release(await realLoaders.de())
    await vi.waitFor(() => expect(html.lang).toBe('de'))
  })

  it('lets the last choice win over a slower earlier one', async () => {
    const settings = await start('en')
    let releaseSlow: (c: Catalog) => void = () => {}
    catalogLoaders.de = () => new Promise<Catalog>((resolve) => (releaseSlow = resolve))
    settings.state.language = 'de'
    await nextTick()
    settings.state.language = 'fr'
    await vi.waitFor(() => expect(html.lang).toBe('fr'))

    releaseSlow(await realLoaders.de())
    await new Promise((r) => setTimeout(r, 0))
    expect(html.lang).toBe('fr')
    expect(useI18n().uiLocale.value).toBe('fr')
  })

  it('keeps the current language and logs when a load fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const settings = await start('de')
    catalogLoaders.fr = () => Promise.reject(new Error('chunk missing'))
    settings.state.language = 'fr'
    await vi.waitFor(() => expect(error).toHaveBeenCalled())
    expect(html.lang).toBe('de')
    expect(useI18n().t('list.markAllRead')).toBe('Alle als gelesen markieren')
  })

  it('keeps English and logs when the first load fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    catalogLoaders.de = () => Promise.reject(new Error('chunk missing'))
    await start('de')
    expect(error).toHaveBeenCalled()
    expect(useI18n().uiLocale.value).toBe('en')
  })
})

describe('telling the main process', () => {
  it('reports the resolved language after init', async () => {
    const send = languageBridge()
    await start('system', ['de-AT'])
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('de')
  })

  it('reports each switch with the resolved code', async () => {
    const send = languageBridge()
    const settings = await start('en')
    settings.state.language = 'ar'
    await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith('ar'))
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('does not report a failed load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const send = languageBridge()
    const settings = await start('de')
    catalogLoaders.fr = () => Promise.reject(new Error('chunk missing'))
    settings.state.language = 'fr'
    await new Promise((r) => setTimeout(r, 0))
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('de')
  })

  it('does not report a stale load', async () => {
    const send = languageBridge()
    const settings = await start('en')
    let releaseSlow: (c: Catalog) => void = () => {}
    catalogLoaders.de = () => new Promise<Catalog>((resolve) => (releaseSlow = resolve))
    settings.state.language = 'de'
    await nextTick()
    settings.state.language = 'fr'
    await vi.waitFor(() => expect(html.lang).toBe('fr'))
    releaseSlow(await realLoaders.de())
    await new Promise((r) => setTimeout(r, 0))
    expect(send.mock.calls.map(([code]) => code)).toEqual(['en', 'fr'])
  })

  it('keeps the switch and logs when reporting fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    languageBridge(async () => {
      throw new Error('ipc down')
    })
    const settings = await start('en')
    settings.state.language = 'de'
    await vi.waitFor(() => expect(html.lang).toBe('de'))
    await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(2))
    expect(useI18n().uiLocale.value).toBe('de')
  })
})

describe('pseudo-locales', () => {
  it('shows bracketed accented English for en-XA, with English rules', async () => {
    await start('en-XA', ['ar'])
    const { t, uiLocale, dir, locale } = useI18n()
    expect(uiLocale.value).toBe('en-XA')
    expect(t('list.markAllRead')).toMatch(/^\[.*\]$/)
    expect(t('list.markAllRead')).not.toBe('Mark all as read')
    expect(dir.value).toBe('ltr')
    expect(locale.value).toBe('en')
    expect(html.lang).toBe('en')
    expect(html.dir).toBe('ltr')
  })

  it('shows English right to left for ar-XB', async () => {
    await start('ar-XB', ['ar'])
    const { t, dir, locale } = useI18n()
    expect(t('list.markAllRead')).toBe('Mark all as read')
    expect(dir.value).toBe('rtl')
    expect(locale.value).toBe('en')
    expect(html.lang).toBe('en')
    expect(html.dir).toBe('rtl')
  })

  it('tells the main process English, never the pseudo code', async () => {
    const send = languageBridge()
    const settings = await start('en-XA')
    settings.state.language = 'ar-XB'
    await vi.waitFor(() => expect(html.dir).toBe('rtl'))
    expect(send.mock.calls.map(([code]) => code)).toEqual(['en', 'en'])
  })

  it('does not load a catalog for a pseudo code', async () => {
    const loader = vi.fn(realLoaders.en)
    catalogLoaders.en = loader
    await start('en-XA')
    expect(loader).not.toHaveBeenCalled()
  })
})

describe('a session-only language', () => {
  it('switches without touching the saved setting', async () => {
    const settings = await start('en')
    await setSessionLanguage('ar-XB')
    expect(html.dir).toBe('rtl')
    expect(useI18n().uiLocale.value).toBe('ar-XB')
    expect(settings.state.language).toBe('en')
  })

  it('resolves only after the swap', async () => {
    await start('en')
    let release: (c: Catalog) => void = () => {}
    catalogLoaders.de = () => new Promise<Catalog>((resolve) => (release = resolve))
    const done = setSessionLanguage('de')
    await nextTick()
    expect(html.lang).toBe('en')
    release(await realLoaders.de())
    await done
    expect(html.lang).toBe('de')
    expect(useI18n().t('list.markAllRead')).toBe('Alle als gelesen markieren')
  })

  it('beats a slower earlier load', async () => {
    const settings = await start('en')
    let releaseSlow: (c: Catalog) => void = () => {}
    catalogLoaders.de = () => new Promise<Catalog>((resolve) => (releaseSlow = resolve))
    settings.state.language = 'de'
    await nextTick()
    await setSessionLanguage('ar-XB')
    releaseSlow(await realLoaders.de())
    await new Promise((r) => setTimeout(r, 0))
    expect(useI18n().uiLocale.value).toBe('ar-XB')
  })

  it('yields to a later change of the setting', async () => {
    const settings = await start('en')
    await setSessionLanguage('ar-XB')
    settings.state.language = 'fr'
    await vi.waitFor(() => expect(html.lang).toBe('fr'))
    expect(html.dir).toBe('ltr')
  })
})

describe('reactivity', () => {
  const Label = defineComponent({
    setup() {
      const { t } = useI18n()
      const ui = useUiStore()
      const count = ref(0)
      return () =>
        h('div', [
          h('button', { onClick: () => count.value++ }, `count ${count.value}`),
          h('p', { id: 'label' }, t('list.markAllRead')),
          h('p', { id: 'selected' }, ui.selectedId ?? 'none')
        ])
    }
  })

  it('re-renders on a switch without remounting, and keeps local and ui state', async () => {
    const settings = await start('en')
    const ui = useUiStore()
    ui.selectedId = 'feed-1:abc'
    ui.settingsSection = 'proxy'
    const wrapper = mount(Label)
    await wrapper.find('button').trigger('click')
    const button = wrapper.find('button').element
    expect(wrapper.find('#label').text()).toBe('Mark all as read')

    settings.state.language = 'de'
    await vi.waitFor(() => expect(wrapper.find('#label').text()).toBe('Alle als gelesen markieren'))

    expect(wrapper.find('button').element).toBe(button)
    expect(wrapper.find('button').text()).toBe('count 1')
    expect(wrapper.find('#selected').text()).toBe('feed-1:abc')
    expect(ui.selectedId).toBe('feed-1:abc')
    expect(ui.settingsSection).toBe('proxy')
  })

  it('gives reka-ui the language direction', async () => {
    const settings = await start('en')
    const wrapper = mount(() =>
      h(ConfigProvider, { dir: useI18n().dir.value }, () => h('span', 'x'))
    )
    settings.state.language = 'ar'
    await vi.waitFor(() => expect(useI18n().dir.value).toBe('rtl'))
    await nextTick()
    expect(wrapper.findComponent(ConfigProvider).props('dir')).toBe('rtl')
  })
})

describe('direction in interpolation', () => {
  it('isolates a Latin value in Arabic, and leaves it plain in German', async () => {
    const settings = await start('ar')
    expect(useI18n().t('language.system', { language: 'Deutsch' })).toBe(
      `${ar.language.system.replace('{language}', '\u2068Deutsch\u2069')}`
    )
    settings.state.language = 'de'
    await vi.waitFor(() => expect(html.lang).toBe('de'))
    expect(useI18n().t('language.system', { language: 'Deutsch' })).toBe(
      de.language.system.replace('{language}', 'Deutsch')
    )
  })

  it('isolates list items in Arabic only', async () => {
    const settings = await start('ar')
    expect(useI18n().format.value.list(['A', 'B'])).toContain('\u2068A\u2069')
    settings.state.language = 'en'
    await vi.waitFor(() => expect(html.lang).toBe('en'))
    expect(useI18n().format.value.list(['A', 'B'])).toBe('A and B')
  })
})

describe('without Pinia', () => {
  it('lets a component call useI18n and render t', () => {
    setActivePinia(undefined)
    const Plain = (): VNode => h('p', useI18n().t('list.markAllRead'))
    expect(mount(Plain).text()).toBe('Mark all as read')
  })
})

describe('missing keys', () => {
  it('warns once per key in development builds', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await start('en')
    const { t } = useI18n()
    const missing = 'nope.nothing' as MessageKey
    t(missing)
    t(missing)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('says English was shown when only the language lacks the key', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    catalogLoaders.de = async () => ({
      ...(await realLoaders.de()),
      time: { ...(await realLoaders.de()).time, justNow: undefined as never }
    })
    await start('de')
    useI18n().t('time.justNow')
    expect(warn).toHaveBeenCalledWith(
      '[i18n] "de" has no text for "time.justNow"; showing English.'
    )
  })

  it('says the key is shown when English lacks it too', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await start('en')
    useI18n().t('nope.nothing' as MessageKey)
    expect(warn).toHaveBeenCalledWith(
      '[i18n] No text for "nope.nothing" in "en" or English; showing the key.'
    )
  })

  it('warns about a placeholder with no value', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await start('en')
    useI18n().t('errors.http')
    expect(warn).toHaveBeenCalledWith('[i18n] "errors.http" has no value for {status}.')
  })
})

describe('segments', () => {
  it('follows the language like t', async () => {
    await start('en')
    const { segments } = useI18n()
    expect(segments('language.title')).toEqual([{ kind: 'text', text: 'Language' }])
    await setSessionLanguage('de')
    expect(segments('language.title')).toEqual([{ kind: 'text', text: 'Sprache' }])
  })
})

describe('systemLocale', () => {
  it('is what System would pick, whichever language is chosen', async () => {
    const settings = await start('fr', ['de-AT', 'en'])
    const { systemLocale, uiLocale } = useI18n()
    expect(uiLocale.value).toBe('fr')
    expect(systemLocale.value).toBe('de')
    settings.state.language = 'system'
    await vi.waitFor(() => expect(uiLocale.value).toBe('de'))
    expect(systemLocale.value).toBe('de')
  })
})
