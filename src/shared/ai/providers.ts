// The one table of provider facts: display names, and for each kind where it is and what the reader
// needs from its site. Provider names are product names, never translated. Code that treats
// providers differently asks for the kind here, not for a provider by name.
import { AI_PROVIDERS, type AiProvider, type HostedProvider, type LocalProvider } from './types'

export interface HostedInfo {
  kind: 'hosted'
  name: string
  /** The only host its requests may reach. */
  host: string
  keyPageUrl: string
}

export interface LocalInfo {
  kind: 'local'
  name: string
  downloadUrl: string
}

export const PROVIDER_INFO: Record<HostedProvider, HostedInfo> & Record<LocalProvider, LocalInfo> =
  {
    anthropic: {
      kind: 'hosted',
      name: 'Claude',
      host: 'api.anthropic.com',
      keyPageUrl: 'https://console.anthropic.com/settings/keys'
    },
    gemini: {
      kind: 'hosted',
      name: 'Gemini',
      host: 'generativelanguage.googleapis.com',
      keyPageUrl: 'https://aistudio.google.com/apikey'
    },
    openai: {
      kind: 'hosted',
      name: 'OpenAI',
      host: 'api.openai.com',
      keyPageUrl: 'https://platform.openai.com/api-keys'
    },
    openrouter: {
      kind: 'hosted',
      name: 'OpenRouter',
      host: 'openrouter.ai',
      keyPageUrl: 'https://openrouter.ai/settings/keys'
    },
    ollama: {
      kind: 'local',
      name: 'Ollama',
      downloadUrl: 'https://ollama.com/download'
    },
    'ollama-cloud': {
      kind: 'hosted',
      name: 'Ollama Cloud',
      host: 'ollama.com',
      keyPageUrl: 'https://ollama.com/settings/keys'
    }
  }

export const isLocalProvider = (provider: AiProvider): provider is LocalProvider =>
  PROVIDER_INFO[provider].kind === 'local'

export const isHostedProvider = (provider: AiProvider): provider is HostedProvider =>
  !isLocalProvider(provider)

export const HOSTED_PROVIDERS: readonly HostedProvider[] = AI_PROVIDERS.filter(isHostedProvider)
