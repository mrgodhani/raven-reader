import { createPinia, setActivePinia } from 'pinia'
import { toast } from 'vue-sonner'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { AiStatus } from '@shared/ai/types'
import type { RavenApi } from '@shared/types'
import { initI18n } from '@/composables/useI18n'
import { createMemoryBackend } from '@/lib/persist'
import { setBridge } from '@/lib/bridge/port'
import { useAiStore } from '@/stores/ai'
import { useSettingsStore } from '@/stores/settings'
import { useI18nTestReset } from '@/test/i18nSetup'
import { SPEECH_FACTS } from '@shared/ai/narration'
import AiSettings from './AiSettings.vue'

vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

useI18nTestReset()

const openExternal = vi.hoisted(() => vi.fn(async () => true))

type Bridge = RavenApi['ai']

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

let status: AiStatus
type Fake = Bridge & {
  saveKey: ReturnType<typeof vi.fn>
  test: ReturnType<typeof vi.fn>
}
function fakeBridge(): Fake {
  return {
    status: vi.fn(async () => status),
    setPrefs: vi.fn(async () => undefined),
    saveKey: vi.fn(async () => ({
      ok: true as const,
      models: [{ id: 'claude-sonnet-x', name: 'Claude Sonnet X' }]
    })),
    removeKey: vi.fn(async () => undefined),
    listModels: vi.fn(async () => ({
      ok: true as const,
      models: [{ id: 'claude-sonnet-x', name: 'Claude Sonnet X' }]
    })),
    test: vi.fn(async () => ({ ok: true as const, ms: 1400 })),
    start: vi.fn(async () => ({ ok: true as const, jobId: 'j' })),
    cancel: vi.fn(async () => undefined),
    digestLatest: vi.fn(async () => null),
    onJob: vi.fn(() => () => undefined)
  } as unknown as Fake
}

let wrapper: VueWrapper | undefined
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.body.innerHTML = ''
})

async function setup(
  options: {
    saved?: object
    status?: Partial<AiStatus>
    desktop?: boolean
    cache?: { cacheInfo: () => Promise<{ bytes: number }>; clearCache: () => Promise<unknown> }
  } = {}
) {
  setActivePinia(createPinia())
  const settings = useSettingsStore()
  await settings.init(createMemoryBackend({ settings: { ai: options.saved ?? {} } }))
  await initI18n(['en'])
  status = {
    enabled: false,
    provider: null,
    model: null,
    hasKey: {
      anthropic: false,
      gemini: false,
      openai: false,
      openrouter: false,
      ollama: false,
      'ollama-cloud': false
    },
    keychain: 'ok',
    ...options.status
  }
  const bridge = fakeBridge()
  const ai = useAiStore()
  // Outside the desktop app there is no bridge to swap in: the store sees the web fallback.
  if (options.desktop ?? true)
    setBridge({
      ai: bridge,
      shell: { openExternal, share: vi.fn(async () => 'unsupported' as const) },
      ...(options.cache ? { narration: options.cache as never } : {})
    })
  await ai.init()
  wrapper = mount(AiSettings, { attachTo: document.body })
  await flushPromises()
  return { settings, ai, bridge, w: wrapper }
}

const ON = { enabled: true, provider: 'anthropic', models: { anthropic: 'claude-sonnet-x' } }
const KEYED = {
  hasKey: {
    anthropic: true,
    gemini: false,
    openai: false,
    openrouter: false,
    ollama: false,
    'ollama-cloud': false
  }
}

describe('AiSettings', () => {
  it('shows only a notice outside the desktop app', async () => {
    const { w } = await setup({ desktop: false })
    expect(w.get('[data-state="desktop-only"]').text()).toContain('AI needs the desktop app')
    expect(w.find('[data-action="ai-enabled"]').exists()).toBe(false)
  })

  it('shows what is sent, and where, before AI is turned on, and nothing else', async () => {
    const { w, settings } = await setup()
    const text = w.text()
    expect(text).toContain('Raven sends the titles and text of the articles')
    expect(text).toContain('Nothing passes through Raven.')
    expect(text).toContain('Nothing is sent until you press Summarise or Catch up')
    expect(text).toContain('free tiers')
    expect(w.text()).not.toContain('Provider')
    expect(settings.state.ai.enabled).toBe(false)
  })

  it('turns on with the switch and then offers the six providers', async () => {
    const { w, settings } = await setup()
    await w.get('[data-action="ai-enabled"]').trigger('click')
    expect(settings.state.ai.enabled).toBe(true)
    const names = w.findAll('[data-provider]').map((n) => n.attributes('data-provider'))
    expect(names).toEqual(['anthropic', 'gemini', 'openai', 'openrouter', 'ollama', 'ollama-cloud'])
    expect(w.text()).toContain('Claude models from Anthropic')
  })

  it('marks providers whose key is saved', async () => {
    const { w } = await setup({ saved: ON, status: { ...KEYED, enabled: true } })
    expect(w.text()).toContain('Key saved')
  })

  it('saves a key without ever putting it in the page, then clears the field', async () => {
    const { w, bridge, ai } = await setup({ saved: { enabled: true, provider: 'anthropic' } })
    const input = w.get('[data-action="key-input"]')
    expect(input.attributes('type')).toBe('password')
    expect(input.attributes('dir')).toBe('ltr')
    expect(w.get('[data-action="save-key"]').attributes('disabled')).toBeDefined()
    await input.setValue('sk-test-secret')
    status = { ...status, ...KEYED }
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(bridge.saveKey).toHaveBeenCalledWith('anthropic', 'sk-test-secret')
    expect(w.html()).not.toContain('sk-test-secret')
    expect(ai.hasKey.anthropic).toBe(true)
    expect(w.get('[data-state="key-saved"]').text()).toContain('Saved in your system keychain')
    expect(w.find('[data-action="key-input"]').exists()).toBe(false)
  })

  it('opens the provider’s key page in the system browser', async () => {
    const { w } = await setup({ saved: { enabled: true, provider: 'gemini' } })
    expect(w.get('[data-action="get-key"]').text()).toBe('Get a key from Gemini')
    await w.get('[data-action="get-key"]').trigger('click')
    expect(openExternal).toHaveBeenCalledWith('https://aistudio.google.com/apikey')
  })

  it('says a rejected key was rejected, naming the provider, without the provider’s own text', async () => {
    const { w, bridge } = await setup({ saved: { enabled: true, provider: 'openai' } })
    bridge.saveKey.mockResolvedValueOnce({ ok: false, error: { code: 'ai-auth' } })
    await w.get('[data-action="key-input"]').setValue('bad')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.get('[data-state="key-error"]').text()).toBe('OpenAI didn’t accept this key.')
  })

  it('offers Try again when the provider can’t be reached', async () => {
    const { w, bridge } = await setup({ saved: { enabled: true, provider: 'openai' } })
    bridge.saveKey.mockResolvedValueOnce({ ok: false, error: { code: 'timeout' } })
    await w.get('[data-action="key-input"]').setValue('k')
    await w.get('form').trigger('submit')
    await flushPromises()
    await w.get('[data-action="retry-key"]').trigger('click')
    await flushPromises()
    expect(bridge.saveKey).toHaveBeenCalledTimes(2)
  })

  it('refuses a key form when the keychain is unavailable', async () => {
    const { w } = await setup({
      saved: { enabled: true, provider: 'anthropic' },
      status: { keychain: 'unavailable' }
    })
    expect(w.get('[data-state="keychain-unavailable"]').text()).toContain(
      'Your system keychain isn’t available'
    )
    expect(w.find('[data-action="key-input"]').exists()).toBe(false)
  })

  it('replaces a saved key through the same field', async () => {
    const { w } = await setup({ saved: ON, status: { ...KEYED, enabled: true } })
    await w.get('[data-action="replace-key"]').trigger('click')
    expect(w.find('[data-action="key-input"]').exists()).toBe(true)
  })

  it('removes a key only after confirming', async () => {
    const { w, bridge } = await setup({ saved: ON, status: { ...KEYED, enabled: true } })
    await w.get('[data-action="remove-key"]').trigger('click')
    await nextTick()
    expect(document.body.textContent).toContain('Remove the Claude key?')
    expect(bridge.removeKey).not.toHaveBeenCalled()
    ;(document.querySelector('[data-action="confirm"]') as HTMLElement).click()
    await flushPromises()
    expect(bridge.removeKey).toHaveBeenCalledWith('anthropic')
  })

  it('tests the connection and reports the model and time', async () => {
    const { w, bridge } = await setup({ saved: ON, status: { ...KEYED, enabled: true } })
    await w.get('[data-action="test-connection"]').trigger('click')
    await flushPromises()
    expect(bridge.test).toHaveBeenCalled()
    expect(w.get('[data-state="test-ok"]').text()).toContain('claude-sonnet-x answered in 1.4')
  })

  it('shows a failed test by its code', async () => {
    const { w, bridge } = await setup({ saved: ON, status: { ...KEYED, enabled: true } })
    bridge.test.mockResolvedValueOnce({ ok: false, error: { code: 'ai-quota' } })
    await w.get('[data-action="test-connection"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-state="test-error"]').text()).toContain('out of credit')
  })

  it('sends nothing to the provider just from opening the page', async () => {
    const { bridge } = await setup({ saved: ON, status: { ...KEYED, enabled: true } })
    expect(bridge.listModels).not.toHaveBeenCalled()
    expect(bridge.test).not.toHaveBeenCalled()
  })

  it('keeps the model choice in settings', async () => {
    const { settings, ai } = await setup({ saved: ON, status: { ...KEYED, enabled: true } })
    ai.chooseModel('another')
    expect(settings.state.ai.models.anthropic).toBe('another')
  })

  it('names the interface language by its own name in the language choice', async () => {
    const { w } = await setup({ saved: ON, status: { ...KEYED, enabled: true } })
    expect(w.text()).toContain('Your interface language (English)')
  })

  describe('Listen', () => {
    const GEM = { enabled: true, provider: 'gemini' }
    const caches = (bytes = 5 * 1024 * 1024) => {
      let size = bytes
      return {
        cacheInfo: vi.fn(async () => ({ bytes: size })),
        clearCache: vi.fn(async () => {
          const freed = size
          size = 0
          return { freed }
        })
      }
    }
    const group = (w: VueWrapper) => w.find('[data-group="listen"]')

    it('is hidden while AI is off', async () => {
      const { w } = await setup({ saved: { provider: 'gemini' } })
      expect(group(w).exists()).toBe(false)
    })

    it('shows only the unsupported line for a provider that cannot speak', async () => {
      const { w } = await setup({ saved: ON })
      expect(group(w).get('[data-state="unsupported"]').text()).toContain(
        'Listen works with Gemini'
      )
      expect(group(w).find('[data-action="narration-voice"]').exists()).toBe(false)
      expect(group(w).find('[data-action="clear-narration-cache"]').exists()).toBe(false)
    })

    it('shows the unsupported line when no provider is chosen', async () => {
      const { w } = await setup({ saved: { enabled: true } })
      expect(group(w).find('[data-state="unsupported"]').exists()).toBe(true)
    })

    it('names the provider and offers a voice select with the default voice', async () => {
      const { w } = await setup({ saved: GEM, cache: caches() })
      expect(group(w).text()).toContain(
        'Listen sends the article’s text to Gemini and uses your key.'
      )
      const trigger = group(w).get('[data-action="narration-voice"]')
      expect(trigger.attributes('dir')).toBe('ltr')
      expect(trigger.text()).toBe(SPEECH_FACTS.gemini!.defaultVoice)
    })

    it('lists every voice by name', async () => {
      const { w } = await setup({ saved: GEM, cache: caches() })
      group(w)
        .get('[data-action="narration-voice"]')
        .element.dispatchEvent(
          new PointerEvent('pointerdown', { button: 0, pointerType: 'mouse', bubbles: true })
        )
      await flushPromises()
      const names = [...document.querySelectorAll('[role="option"]')].map((n) => n.textContent)
      expect(names).toEqual([...SPEECH_FACTS.gemini!.voices])
    })

    it('shows a saved voice and speed', async () => {
      const { w } = await setup({
        saved: { ...GEM, narration: { voice: { gemini: 'Puck' }, speed: 1.5 } },
        cache: caches()
      })
      expect(group(w).get('[data-action="narration-voice"]').text()).toBe('Puck')
      expect(group(w).get('[data-action="narration-speed"]').text()).toBe('1.5×')
    })

    it('persists a changed voice and pushes it to main', async () => {
      const { w, bridge, settings } = await setup({ saved: GEM, cache: caches() })
      group(w)
        .get('[data-action="narration-voice"]')
        .element.dispatchEvent(
          new PointerEvent('pointerdown', { button: 0, pointerType: 'mouse', bubbles: true })
        )
      await flushPromises()
      const option = [...document.querySelectorAll('[role="option"]')].find(
        (n) => n.textContent === 'Puck'
      ) as HTMLElement
      option.click()
      await flushPromises()
      expect(settings.state.ai.narration.voice.gemini).toBe('Puck')
      expect(bridge.setPrefs).toHaveBeenLastCalledWith(
        expect.objectContaining({
          narration: expect.objectContaining({ voice: { gemini: 'Puck' } })
        })
      )
    })

    it('persists a changed default speed', async () => {
      const { w, settings } = await setup({ saved: GEM, cache: caches() })
      expect(group(w).get('[data-action="narration-speed"]').text()).toBe('1×')
      group(w)
        .get('[data-action="narration-speed"]')
        .element.dispatchEvent(
          new PointerEvent('pointerdown', { button: 0, pointerType: 'mouse', bubbles: true })
        )
      await flushPromises()
      const labels = [...document.querySelectorAll('[role="option"]')].map((n) => n.textContent)
      expect(labels).toEqual(['1×', '1.25×', '1.5×', '2×'])
      ;(
        [...document.querySelectorAll('[role="option"]')].find(
          (n) => n.textContent === '2×'
        ) as HTMLElement
      ).click()
      await flushPromises()
      expect(settings.state.ai.narration.speed).toBe(2)
    })

    it('shows the cache size and clears it with a toast', async () => {
      const cache = caches()
      const { w } = await setup({ saved: GEM, cache })
      expect(group(w).get('[data-state="cache-size"]').text()).toBe('5 MB kept on this computer')
      await group(w).get('[data-action="clear-narration-cache"]').trigger('click')
      await flushPromises()
      expect(cache.clearCache).toHaveBeenCalled()
      expect(toast.success).toHaveBeenCalledWith('Narration audio cleared')
      expect(group(w).get('[data-state="cache-size"]').text()).toBe('0 bytes kept on this computer')
    })

    it('disables the clear button at zero bytes', async () => {
      const { w } = await setup({ saved: GEM, cache: caches(0) })
      const button = group(w).get('[data-action="clear-narration-cache"]')
      expect(button.attributes('aria-disabled')).toBe('true')
      expect(button.attributes('disabled')).toBeDefined()
    })

    it('tolerates cache failures without a crash', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const cache = {
        cacheInfo: vi.fn(async () => {
          throw new Error('boom')
        }),
        clearCache: vi.fn(async () => undefined)
      }
      const { w } = await setup({ saved: GEM, cache })
      expect(group(w).find('[data-state="cache-size"]').exists()).toBe(false)
      expect(error).toHaveBeenCalled()
      error.mockRestore()
    })

    it('uses no physical left or right utilities', async () => {
      const { w } = await setup({ saved: GEM, cache: caches() })
      expect(group(w).html()).not.toMatch(/class="[^"]*\b(pl|pr|ml|mr|left|right|text-left)-/)
    })
  })
})

describe('Ollama on this computer', () => {
  const OLLAMA = { enabled: true, provider: 'ollama' }
  const NO_KEYCHAIN = { status: { keychain: 'unavailable' as const } }
  type W = Awaited<ReturnType<typeof setup>>['w']
  const connect = async (w: W, address?: string): Promise<void> => {
    if (address !== undefined) await w.get('[data-action="ollama-address"]').setValue(address)
    await w.get('form').trigger('submit')
    await flushPromises()
  }
  const chosen = (id: string) => ({ ...OLLAMA, models: { ollama: id } })

  it('asks for an address, not a key, and sends nothing by itself', async () => {
    const { w, bridge } = await setup({ saved: OLLAMA, ...NO_KEYCHAIN })
    const field = w.get<HTMLInputElement>('[data-action="ollama-address"]')
    expect(field.element.value).toBe('http://127.0.0.1:11434')
    expect(field.attributes('dir')).toBe('ltr')
    expect(w.find('[data-action="key-input"]').exists()).toBe(false)
    expect(w.find('[data-state="keychain-unavailable"]').exists()).toBe(false)
    expect(w.find('[data-action="model-input"]').exists()).toBe(false)
    expect(bridge.listModels).not.toHaveBeenCalled()
    await w.get('[data-action="get-ollama"]').trigger('click')
    expect(openExternal).toHaveBeenCalledWith('https://ollama.com/download')
  })

  it('connects, tidies the address and offers the models', async () => {
    const { w, bridge, settings } = await setup({ saved: OLLAMA, ...NO_KEYCHAIN })
    await connect(w, '127.0.0.1')
    expect(bridge.listModels).toHaveBeenCalledWith('ollama')
    expect(w.get<HTMLInputElement>('[data-action="ollama-address"]').element.value).toBe(
      'http://127.0.0.1:11434'
    )
    expect(w.get('[data-state="connected"]').text()).toBe('Connected')
    expect(settings.state.ai.models.ollama).toBe('claude-sonnet-x')
    expect(w.find('[data-action="test-connection"]').attributes('disabled')).toBeUndefined()
    expect(w.get('[data-state="first-run"]').text()).toContain('a few minutes')
  })

  it('refuses an address elsewhere beside the field', async () => {
    const { w, bridge } = await setup({ saved: OLLAMA })
    await connect(w, 'http://192.168.1.5:11434')
    expect(w.get('[data-state="address-invalid"]').text()).toBe(
      'Enter an address on this computer, like http://127.0.0.1:11434.'
    )
    expect(w.get('[data-action="ollama-address"]').attributes('aria-invalid')).toBe('true')
    expect(bridge.listModels).not.toHaveBeenCalled()
    await w.get('[data-action="ollama-address"]').setValue('localhost')
    expect(w.find('[data-state="address-invalid"]').exists()).toBe(false)
  })

  it('says once why it can’t connect', async () => {
    const { w, bridge } = await setup({ saved: chosen('m') })
    vi.mocked(bridge.listModels).mockResolvedValue({
      ok: false,
      error: { code: 'ollama-unreachable' }
    })
    await connect(w)
    expect(w.findAll('[role="alert"]').map((a) => a.text())).toEqual([
      'Raven can’t reach Ollama. Check that it’s running.'
    ])
  })

  it('says why in the picker while an address is being typed', async () => {
    const { w, bridge } = await setup({ saved: chosen('m') })
    vi.mocked(bridge.listModels).mockResolvedValue({
      ok: false,
      error: { code: 'ollama-unreachable' }
    })
    await w.get('[data-action="ollama-address"]').setValue('http://127.0.0.1:9')
    await w.get('[data-action="refresh-models"]').trigger('click')
    await flushPromises()
    expect(w.findAll('[role="alert"]')).toHaveLength(1)
    expect(w.get('[data-state="models-failed"]').text()).toContain('Raven can’t reach Ollama.')
  })

  it('keeps the picker and its Refresh button through a refresh, even a failed one', async () => {
    const { w, bridge } = await setup({ saved: OLLAMA })
    vi.mocked(bridge.listModels).mockResolvedValue({ ok: true, models: [] })
    await connect(w)
    const button = w.get('[data-action="refresh-models"]').element
    let answer: (reply: Awaited<ReturnType<Bridge['listModels']>>) => void = () => undefined
    vi.mocked(bridge.listModels).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await w.get('[data-action="refresh-models"]').trigger('click')
    expect(w.get('[data-action="refresh-models"]').element).toBe(button)
    answer({ ok: false, error: { code: 'ollama-unreachable' } })
    await flushPromises()
    expect(w.get('[data-action="refresh-models"]').element).toBe(button)
  })

  it('can connect to another address while the first is still being asked', async () => {
    const { w, bridge } = await setup({ saved: OLLAMA })
    vi.mocked(bridge.listModels).mockReturnValueOnce(new Promise(() => undefined))
    await connect(w, '127.0.0.1:8080')
    const button = w.get('[data-action="connect"]')
    expect(button.attributes('disabled')).toBeDefined()
    await w.get('[data-action="ollama-address"]').setValue('127.0.0.1:11434')
    expect(button.attributes('disabled')).toBeUndefined()
    await connect(w)
    expect(w.get('[data-state="connected"]').text()).toBe('Connected')
  })

  it('shows a saved model after a restart, asking only when the picker opens', async () => {
    const { w, bridge } = await setup({ saved: chosen('m') })
    const picker = w.get<HTMLInputElement>('[data-action="model-input"]')
    expect(picker.element.value).toBe('m')
    expect(bridge.listModels).not.toHaveBeenCalled()
    await picker.trigger('focusin')
    expect(bridge.listModels).toHaveBeenCalledTimes(1)
  })

  it('says what to do with no models, and points cloud models to Ollama Cloud', async () => {
    const { w, bridge } = await setup({ saved: OLLAMA })
    vi.mocked(bridge.listModels).mockResolvedValue({ ok: true, models: [] })
    await connect(w)
    const none = 'Ollama has no models Raven can use. Install one in Ollama, then refresh the list.'
    expect(w.get('[data-state="no-models"]').text()).toBe(none)
    vi.mocked(bridge.listModels).mockResolvedValue({ ok: true, models: [], cloudOnly: true })
    await connect(w)
    expect(w.get('[data-state="no-models"]').text()).toBe(
      `${none} For Ollama’s cloud models, choose Ollama Cloud above.`
    )
  })

  it('mentions a key only in what is said of every provider', async () => {
    const { w } = await setup({ saved: chosen('m'), ...NO_KEYCHAIN })
    await connect(w)
    const shared = [
      w.get('label').text(),
      'on your own key, or on this computer',
      'through one key'
    ]
    const rest = shared.reduce((text, part) => text.replace(part, ''), w.text())
    expect(rest).not.toMatch(/\bkeys?\b/i)
  })

  it('Ollama Cloud takes a key like the others', async () => {
    const { w } = await setup({ saved: { enabled: true, provider: 'ollama-cloud' } })
    expect(w.find('[data-action="ollama-address"]').exists()).toBe(false)
    expect(w.find('[data-action="key-input"]').exists()).toBe(true)
    await w.get('[data-action="get-key"]').trigger('click')
    expect(openExternal).toHaveBeenCalledWith('https://ollama.com/settings/keys')
  })
})
