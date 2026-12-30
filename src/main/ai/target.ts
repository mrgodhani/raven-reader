// Where an AI request goes: one provider and one model, taken together from the preferences. A job
// keeps the target it started with, so a change in Settings can't redirect it partway.
import { isLocalProvider } from '../../shared/ai/providers'
import type { AiPrefs, AiProvider } from '../../shared/ai/types'

export interface AiTarget {
  provider: AiProvider
  model: string
  /** Where a provider on this computer is. Absent for a hosted one. */
  address?: string
}

/** The target chosen in the preferences: null unless AI is on with a provider and its model. */
export function aiTarget(prefs: AiPrefs): AiTarget | null {
  const { enabled, provider } = prefs
  const model = provider ? prefs.models[provider] : undefined
  if (!enabled || !provider || !model) return null
  return isLocalProvider(provider)
    ? { provider, model, address: prefs.ollamaAddress }
    : { provider, model }
}
