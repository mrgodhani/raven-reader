import { defineStore } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import { suggestModel } from '@shared/ai/models'
import {
  AI_PROVIDERS,
  type AiJob,
  type AiJobEvent,
  type AiModel,
  type AiProvider,
  type AiResult,
  type AiStatus
} from '@shared/ai/types'
import type { AiOutputLanguage } from '@shared/ai/language'
import type { NARRATION_SPEEDS } from '@shared/ai/narration'
import type { DigestRecord, DigestRequest } from '@shared/ai/digest'
import type { CodedError } from '@shared/errors'
import { isLocaleCode } from '@shared/i18n/locales'
import { useI18n } from '@/composables/useI18n'
import { bridge, isDesktop } from '@/lib/bridge/port'
import { mirrorSetting, type MirroredSetting } from '@/lib/mirrorSetting'
import { useSettingsStore } from './settings'

export interface ModelList {
  phase: 'idle' | 'loading' | 'ready' | 'failed'
  models: AiModel[]
  error: CodedError | null
}

const emptyList = (): ModelList => ({ phase: 'idle', models: [], error: null })

const NO_KEYS: AiStatus['hasKey'] = {
  anthropic: false,
  gemini: false,
  openai: false,
  openrouter: false
}

/**
 * The reader's side of AI: what the main process says (status), the model lists it fetched, the
 * actions behind Settings › AI, and the job events later features listen to. Renderer code reaches
 * the main process only through `bridge().ai`, asked at each call so a preview or test can swap
 * it first; a key goes out through `saveKey` and never comes back.
 */
export const useAiStore = defineStore('ai', () => {
  const settings = useSettingsStore()
  const status = ref<AiStatus | null>(null)
  /** False outside the desktop app, where keys can't be kept and AI shows only a notice. */
  const desktop = ref(true)
  const lists = reactive<Record<AiProvider, ModelList>>({
    anthropic: emptyList(),
    gemini: emptyList(),
    openai: emptyList(),
    openrouter: emptyList()
  })
  const keyAction = reactive<{
    provider: AiProvider | null
    pending: boolean
    error: CodedError | null
  }>({ provider: null, pending: false, error: null })
  const testAction = reactive<{ pending: boolean; ms: number | null; error: CodedError | null }>({
    pending: false,
    ms: null,
    error: null
  })

  /**
   * Counts the times main stopped every job: AI turned off, the provider changed, or the key in use
   * removed. A cancelled job sends no event, so the stores watch this to show their runs as stopped.
   */
  const interrupted = ref(0)

  let mirror: MirroredSetting | null = null
  let stopJobs: (() => void) | null = null
  const loads = new Map<AiProvider, Promise<void>>()
  const jobListeners = new Set<(event: AiJobEvent) => void>()

  const prefs = computed(() => settings.state.ai)
  const enabled = computed(() => prefs.value.enabled)
  const narration = computed(() => prefs.value.narration)
  const outputLanguage = computed(() => prefs.value.outputLanguage)
  const provider = computed(() => prefs.value.provider)
  const model = computed(() =>
    provider.value ? (prefs.value.models[provider.value] ?? null) : null
  )
  const hasKey = computed(() => status.value?.hasKey ?? NO_KEYS)
  const keychainOk = computed(() => status.value?.keychain === 'ok')
  const activeList = computed(() => (provider.value ? lists[provider.value] : null))

  /**
   * The chosen model is no longer offered. Only known once a list has been fetched this session:
   * nothing is sent just to find out, so before that a chosen model counts.
   */
  const modelGone = computed(() => {
    const list = activeList.value
    return (
      list !== null &&
      list.phase === 'ready' &&
      model.value !== null &&
      !list.models.some((m) => m.id === model.value)
    )
  })

  /** AI is on, the active provider has a key, and a model is chosen that the list still has. */
  const ready = computed(
    () =>
      prefs.value.enabled &&
      provider.value !== null &&
      hasKey.value[provider.value] &&
      model.value !== null &&
      !modelGone.value
  )

  async function refreshStatus(): Promise<void> {
    try {
      status.value = await bridge().ai.status()
    } catch {
      status.value = null
    }
  }

  function preselect(forProvider: AiProvider, models: AiModel[]): void {
    if (prefs.value.models[forProvider]) return
    const suggested = suggestModel(forProvider, models)
    if (suggested) settings.state.ai.models[forProvider] = suggested
  }

  function adopt(forProvider: AiProvider, result: AiResult<{ models: AiModel[] }>): void {
    if (result.ok) {
      lists[forProvider] = { phase: 'ready', models: result.models, error: null }
      preselect(forProvider, result.models)
    } else {
      lists[forProvider] = { phase: 'failed', models: [], error: result.error }
    }
  }

  /**
   * Starts (or restarts) talking to the main process. Re-callable: it stops the previous
   * subscription and mirror first, which is how a preview that swaps the bridge takes over.
   */
  async function init(): Promise<void> {
    dispose()
    desktop.value = isDesktop('ai')
    await refreshStatus()
    stopJobs = bridge().ai.onJob((event) => {
      for (const listener of [...jobListeners]) listener(event)
    })
    // The helper sends a plain copy (the bridge needs data, not a Pinia Proxy); main validates it again.
    mirror = mirrorSetting({
      label: 'AI settings',
      source: () => prefs.value,
      send: (p) => bridge().ai.setPrefs(p),
      after: refreshStatus
    })
  }

  function dispose(): void {
    mirror?.stop()
    stopJobs?.()
    mirror = null
    stopJobs = null
  }

  /** Fetches the provider's model list; once a list is held it is reused unless `force` is set. */
  function loadModels(forProvider: AiProvider, options: { force?: boolean } = {}): Promise<void> {
    const pending = loads.get(forProvider)
    if (pending) return pending
    if (lists[forProvider].phase === 'ready' && !options.force) return Promise.resolve()
    lists[forProvider] = { ...lists[forProvider], phase: 'loading', error: null }
    const run = (async () => {
      try {
        adopt(forProvider, await bridge().ai.listModels(forProvider))
      } catch {
        lists[forProvider] = { phase: 'failed', models: [], error: { code: 'check-failed' } }
      } finally {
        loads.delete(forProvider)
      }
    })()
    loads.set(forProvider, run)
    return run
  }

  async function saveKey(forProvider: AiProvider, key: string): Promise<AiResult<object>> {
    keyAction.provider = forProvider
    keyAction.pending = true
    keyAction.error = null
    try {
      const result = await bridge().ai.saveKey(forProvider, key)
      if (result.ok) {
        // The check listed the models, so the picker has them already.
        adopt(forProvider, result)
        await refreshStatus()
        return { ok: true }
      }
      keyAction.error = result.error
      return result
    } catch {
      const error: CodedError = { code: 'check-failed' }
      keyAction.error = error
      return { ok: false, error }
    } finally {
      keyAction.pending = false
    }
  }

  async function removeKey(forProvider: AiProvider): Promise<void> {
    if (forProvider === provider.value) interrupted.value += 1
    await bridge().ai.removeKey(forProvider)
    lists[forProvider] = emptyList()
    if (keyAction.provider === forProvider) keyAction.error = null
    resetTest()
    await refreshStatus()
  }

  let testRun = 0
  function resetTest(): void {
    testRun += 1
    testAction.pending = false
    testAction.ms = null
    testAction.error = null
  }

  async function test(): Promise<void> {
    const run = ++testRun
    testAction.pending = true
    testAction.ms = null
    testAction.error = null
    try {
      const result = await bridge().ai.test()
      // A result that arrives after the test was reset (key removed, provider changed) is stale.
      if (run !== testRun) return
      if (result.ok) testAction.ms = result.ms
      else testAction.error = result.error
    } catch {
      if (run === testRun) testAction.error = { code: 'check-failed' }
    } finally {
      if (run === testRun) testAction.pending = false
    }
  }

  // A result belongs to the provider and model it was for.
  watch([provider, model], resetTest)

  watch([provider, enabled], () => (interrupted.value += 1), { flush: 'sync' })

  function setEnabled(enabled: boolean): void {
    settings.state.ai.enabled = enabled
  }

  function chooseProvider(next: AiProvider): void {
    settings.state.ai.provider = next
  }

  function chooseModel(id: string): void {
    const active = provider.value
    if (active) settings.state.ai.models[active] = id
  }

  function setOutputLanguage(next: 'interface' | 'article'): void {
    settings.state.ai.outputLanguage = next
  }

  function setNarrationVoice(p: AiProvider, voice: string): void {
    settings.state.ai.narration.voice[p] = voice
  }

  function setNarrationSpeed(speed: (typeof NARRATION_SPEEDS)[number]): void {
    settings.state.ai.narration.speed = speed
  }

  // For features that start jobs: the bridge's events, fanned out.
  /** The language a job begun now should write in: the interface's, or each article's own. */
  function jobLanguage(): AiOutputLanguage {
    if (outputLanguage.value === 'article') return 'article'
    // A development pseudo-locale isn't a language to write in.
    const code = useI18n().uiLocale.value
    return isLocaleCode(code) ? code : 'en'
  }

  function start(job: AiJob): Promise<AiResult<{ jobId: string }>> {
    return bridge().ai.start(job)
  }
  function cancel(jobId: string): Promise<void> {
    return Promise.resolve(bridge().ai.cancel(jobId))
  }
  function digestLatest(request: DigestRequest): Promise<DigestRecord | null> {
    return Promise.resolve(bridge().ai.digestLatest(request))
  }
  function onJob(listener: (event: AiJobEvent) => void): () => void {
    jobListeners.add(listener)
    return () => jobListeners.delete(listener)
  }

  return {
    status,
    desktop,
    enabled,
    outputLanguage,
    narration,
    lists,
    keyAction,
    testAction,
    provider,
    model,
    hasKey,
    keychainOk,
    modelGone,
    ready,
    interrupted,
    providers: AI_PROVIDERS,
    init,
    dispose,
    refreshStatus,
    loadModels,
    saveKey,
    removeKey,
    test,
    resetTest,
    setEnabled,
    chooseProvider,
    chooseModel,
    setOutputLanguage,
    jobLanguage,
    setNarrationVoice,
    setNarrationSpeed,
    start,
    cancel,
    digestLatest,
    onJob
  }
})
