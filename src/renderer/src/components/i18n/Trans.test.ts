import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { catalogLoaders } from '@shared/i18n/catalogs'
import de from '@shared/i18n/catalogs/de.json'
import fr from '@shared/i18n/catalogs/fr.json'
import { createMemoryBackend } from '@/lib/persist'
import { initI18n, setSessionLanguage } from '@/composables/useI18n'
import { useSettingsStore } from '@/stores/settings'
import { useI18nTestReset } from '@/test/i18nSetup'
import Trans from './Trans.vue'

vi.mock('@shared/i18n/catalogs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/i18n/catalogs')>()
  return { ...actual, catalogLoaders: { ...actual.catalogLoaders } }
})

const realLoaders = { ...catalogLoaders }

/** No real message uses tags yet, so give `language.description` some in de and fr. */
function withTags(): void {
  const tagged = <T extends { language: object }>(c: T, text: string): T => ({
    ...c,
    language: { ...c.language, description: text }
  })
  Object.assign(catalogLoaders, {
    de: async () => tagged(de, 'Hallo {#b}Welt{/b}, {name}!'),
    fr: async () => tagged(fr, 'Salut {#b}monde{/b}.')
  })
}

async function start(): Promise<void> {
  await useSettingsStore().init(createMemoryBackend({ settings: { language: 'de' } }))
  await initI18n(['de'])
}

/** Trans has several root nodes, and `wrapper.text()` trims each, so read a host element. */
function render(options: Parameters<typeof mount<typeof Trans>>[1]): HTMLElement {
  const host = document.createElement('p')
  mount(Trans, { ...options, attachTo: host })
  return host
}

useI18nTestReset()
afterEach(() => Object.assign(catalogLoaders, realLoaders))

describe('Trans', () => {
  it('renders a plain message as text', async () => {
    const w = render({ props: { k: 'language.title' } })
    expect(w.textContent).toBe('Language')
  })

  it('gives the named slot the text between the tags, with params filled', async () => {
    withTags()
    await start()
    const w = render({
      props: { k: 'language.description', params: { name: 'Jo' } },
      slots: { b: '<template #b="{ text }"><strong>{{ text }}</strong></template>' }
    })
    expect(w.innerHTML).toContain('<strong>Welt</strong>')
    expect(w.textContent).toBe('Hallo Welt, Jo!')
  })

  it('shows the slot text plainly when the parent supplies no such slot', async () => {
    withTags()
    await start()
    const w = render({ props: { k: 'language.description', params: { name: 'Jo' } } })
    expect(w.textContent).toBe('Hallo Welt, Jo!')
    expect(w.querySelector('strong')).toBeNull()
  })

  it('never interprets HTML in a message or a param', async () => {
    withTags()
    await start()
    const w = render({ props: { k: 'language.description', params: { name: '<i>x</i>' } } })
    expect(w.querySelector('i')).toBeNull()
    expect(w.textContent).toContain('<i>x</i>')
  })

  it('re-renders when the language changes', async () => {
    withTags()
    await start()
    const w = render({
      props: { k: 'language.description', params: { name: 'Jo' } },
      slots: { b: '<template #b="{ text }"><strong>{{ text }}</strong></template>' }
    })
    expect(w.textContent).toBe('Hallo Welt, Jo!')
    await setSessionLanguage('fr')
    expect(w.textContent).toBe('Salut monde.')
    expect(w.querySelector('strong')?.textContent).toBe('monde')
  })
})
