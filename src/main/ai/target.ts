// Where an AI request goes: one provider and one model, taken together from the preferences. A job
// keeps the target it started with, so a change in Settings can't redirect it partway.
import type { AiPrefs, AiProvider } from '../../shared/ai/types'

export interface AiTarget {
  provider: AiProvider
  model: string
}

/** The target chosen in the preferences: null unless AI is on with a provider and its model. */
export function aiTarget(prefs: AiPrefs): AiTarget | null {
  const { enabled, provider } = prefs
  const model = provider ? prefs.models[provider] : undefined
  if (!enabled || !provider || !model) return null
  return { provider, model }
}
