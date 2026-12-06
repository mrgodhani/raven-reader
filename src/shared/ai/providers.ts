// The one table of provider facts: display names, API hosts and the page where a key is made.
// Provider names are product names, never translated.
import type { AiProvider } from './types'

export const PROVIDER_INFO: Record<AiProvider, { name: string; host: string; keyPageUrl: string }> =
  {
    anthropic: {
      name: 'Claude',
      host: 'api.anthropic.com',
      keyPageUrl: 'https://console.anthropic.com/settings/keys'
    },
    gemini: {
      name: 'Gemini',
      host: 'generativelanguage.googleapis.com',
      keyPageUrl: 'https://aistudio.google.com/apikey'
    },
    openai: {
      name: 'OpenAI',
      host: 'api.openai.com',
      keyPageUrl: 'https://platform.openai.com/api-keys'
    },
    openrouter: {
      name: 'OpenRouter',
      host: 'openrouter.ai',
      keyPageUrl: 'https://openrouter.ai/settings/keys'
    }
  }
