// Repairs AI preferences one field at a time: whatever isn't usable falls back to the default.
// Shared by the settings store (saved values) and the main process (what the renderer sends).
import {
  AI_PROVIDERS,
  MAX_MODEL_ID_LENGTH,
  defaultAiPrefs,
  isAiProvider,
  type AiPrefs,
  type AiProvider
} from './types'
import { normalizeOllamaAddress } from './ollamaAddress'
import { NARRATION_SPEEDS, SPEECH_FACTS, type NarrationPrefs } from './narration'

function repairNarration(value: unknown): NarrationPrefs {
  const o = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const savedVoices =
    typeof o.voice === 'object' && o.voice !== null && !Array.isArray(o.voice)
      ? (o.voice as Record<string, unknown>)
      : {}
  const voice: NarrationPrefs['voice'] = {}
  for (const provider of AI_PROVIDERS) {
    const name = Object.hasOwn(savedVoices, provider) ? savedVoices[provider] : undefined
    const facts = SPEECH_FACTS[provider]
    if (typeof name === 'string' && facts?.voices.includes(name)) voice[provider] = name
  }
  const speed = (NARRATION_SPEEDS as readonly unknown[]).includes(o.speed)
    ? (o.speed as NarrationPrefs['speed'])
    : defaultAiPrefs().narration.speed
  return { voice, speed }
}

export function repairAiPrefs(value: unknown): AiPrefs {
  const o = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const defaults = defaultAiPrefs()
  const models: Partial<Record<AiProvider, string>> = {}
  const saved =
    typeof o.models === 'object' && o.models !== null && !Array.isArray(o.models)
      ? (o.models as Record<string, unknown>)
      : {}
  for (const provider of AI_PROVIDERS) {
    const id = Object.hasOwn(saved, provider) ? saved[provider] : undefined
    if (typeof id === 'string' && id.length > 0 && id.length <= MAX_MODEL_ID_LENGTH) {
      models[provider] = id
    }
  }
  return {
    enabled: typeof o.enabled === 'boolean' ? o.enabled : defaults.enabled,
    provider: isAiProvider(o.provider) ? o.provider : defaults.provider,
    models,
    ollamaAddress: normalizeOllamaAddress(o.ollamaAddress) ?? defaults.ollamaAddress,
    outputLanguage:
      o.outputLanguage === 'interface' || o.outputLanguage === 'article'
        ? o.outputLanguage
        : defaults.outputLanguage,
    narration: repairNarration(o.narration)
  }
}
