import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import { createMemoryBackend } from '@/lib/persist'
import { sampleLibraryBackend } from '@/lib/sampleBackend'
import { useAiDigestStore } from '@/stores/aiDigest'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { LOCALES } from '@shared/i18n/locales'
import {
  applyPreviewParams,
  parseAiParam,
  parseFullParam,
  parseLangParam,
  parseRefreshParam,
  previewAiBridge
} from './preview'

describe('parseLangParam', () => {
  it.each(LOCALES.map((l) => l.code))('accepts the language %s', (code) => {
    expect(parseLangParam(`?lang=${code}`)).toBe(code)
  })

  it.each(['en-XA', 'ar-XB'])('accepts the pseudo-locale %s', (code) => {
    expect(parseLangParam(`?theme=dark&lang=${code}`)).toBe(code)
  })

  it.each(['?lang=xx', '?lang=', '?lang=system', '?lang=pt-br', '?theme=dark', ''])(
    'ignores %j',
    (search) => {
      expect(parseLangParam(search)).toBeNull()
    }
  )
})

describe('parseFullParam', () => {
  it('returns null when no full-article state is asked for', () => {
    expect(parseFullParam('?select=a')).toBeNull()
    expect(parseFullParam('?full=other')).toBeNull()
  })

  it('opens loading for full=loading', () => {
    expect(parseFullParam('?full=loading')).toBe('loading')
  })

  it('opens shown with a fixture that has prose and a TypeScript code block', () => {
    const state = parseFullParam('?full=shown')
    expect(state).toEqual({ html: expect.stringContaining('<pre><code class="language-ts">') })
    expect((state as { html: string }).html).toContain('<p>')
  })

  it('opens an error with the code named by fullerror', () => {
    expect(parseFullParam('?full=error&fullerror=not-a-page')).toEqual({ code: 'not-a-page' })
  })

  it('defaults the error to no-article', () => {
    expect(parseFullParam('?full=error')).toEqual({ code: 'no-article' })
  })

  it.each(['bogus', 'http', ''])('falls back to no-article for fullerror=%j', (code) => {
    expect(parseFullParam(`?full=error&fullerror=${code}`)).toEqual({ code: 'no-article' })
  })
})

describe('parseRefreshParam', () => {
  const now = new Date('2026-12-01T10:00:00.000Z')

  it('returns null when no refresh state is asked for', () => {
    expect(parseRefreshParam('?theme=dark', now)).toBeNull()
    expect(parseRefreshParam('?refresh=sometimes', now)).toBeNull()
  })

  it('opens mid-run at 12 of 40 feeds', () => {
    expect(parseRefreshParam('?refresh=running', now)).toEqual({
      status: { phase: 'running', done: 12, total: 40, failed: 0, lastRunAt: null },
      failing: 0
    })
  })

  it('opens five minutes after a clean run', () => {
    expect(parseRefreshParam('?refresh=updated', now)?.status).toMatchObject({
      phase: 'idle',
      failed: 0,
      lastRunAt: '2026-12-01T09:55:00.000Z'
    })
  })

  it('opens after a run with two feeds that failed', () => {
    const state = parseRefreshParam('?refresh=failed', now)
    expect(state?.failing).toBe(2)
    expect(state?.status.failed).toBe(2)
  })
})

describe('parseAiParam', () => {
  it('reads the five states and nothing else', () => {
    expect(parseAiParam('?ai=saved')).toBe('saved')
    expect(parseAiParam('?ai=keychain')).toBe('keychain')
    expect(parseAiParam('?ai=bogus')).toBeNull()
    expect(parseAiParam('?theme=dark')).toBeNull()
  })

  it('gives a bridge that stores no key and says what the state is', async () => {
    const bridge = previewAiBridge('nokey')
    expect((await bridge.status()).hasKey.anthropic).toBe(false)
    await bridge.saveKey('anthropic', 'anything')
    expect((await bridge.status()).hasKey.anthropic).toBe(true)
    expect((await previewAiBridge('keychain').status()).keychain).toBe('unavailable')
  })
})

describe('?catchup= in applyPreviewParams', () => {
  it('opens the briefing on the fake bridge', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    await useSettingsStore(pinia).init(createMemoryBackend())
    await useLibraryStore(pinia).init(await sampleLibraryBackend())
    await applyPreviewParams(pinia, '?catchup=done&theme=dark')
    await flushPromises()
    const ui = useUiStore(pinia)
    expect(useSettingsStore(pinia).state.theme).toBe('dark')
    expect(ui.catchUp).toEqual({ kind: 'all' })
    expect(useAiDigestStore(pinia).stateByKey(ui.catchUpKey!).phase).toBe('done')
  })
})
