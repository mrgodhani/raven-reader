import type { AiProvider } from '../../../shared/ai/types'
import { anthropic } from './anthropic'
import { gemini } from './gemini'
import { openai } from './openai'
import { openrouter } from './openrouter'
import type { ProviderAdapter } from './types'

/** The four adapters, one per provider. Adding a provider means adding one here. */
export const adapters: Record<AiProvider, ProviderAdapter> = {
  anthropic,
  gemini,
  openai,
  openrouter
}
