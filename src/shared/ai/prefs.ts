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
    outputLanguage:
      o.outputLanguage === 'interface' || o.outputLanguage === 'article'
        ? o.outputLanguage
        : defaults.outputLanguage
  }
}
