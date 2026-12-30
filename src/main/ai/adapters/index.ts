import type { HostedProvider } from '../../../shared/ai/types'
import { anthropic } from './anthropic'
import { gemini } from './gemini'
import { ollamaCloud } from './ollamaCloud'
import { openai } from './openai'
import { openrouter } from './openrouter'
import type { ProviderAdapter } from './types'

/** One adapter per hosted provider. Adding a provider means adding one here. */
export const adapters: Record<HostedProvider, ProviderAdapter> = {
  anthropic,
  gemini,
  openai,
  openrouter,
  'ollama-cloud': ollamaCloud
}
