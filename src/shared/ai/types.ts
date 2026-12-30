// The AI-providers contracts, shared by the main process, the preload bridge and the renderer.
import type { CodedError } from '../errors'
import type { NarrationPrefs } from './narration'
import { DEFAULT_OLLAMA_ADDRESS } from './ollamaAddress'

export const AI_PROVIDERS = [
  'anthropic',
  'gemini',
  'openai',
  'openrouter',
  'ollama',
  'ollama-cloud'
] as const
export type AiProvider = (typeof AI_PROVIDERS)[number]
/** Runs on the reader's own computer: no key, no keychain, no proxy. */
export type LocalProvider = 'ollama'
/** Answers over https, on the reader's own key. */
export type HostedProvider = Exclude<AiProvider, LocalProvider>

export function isAiProvider(value: unknown): value is AiProvider {
  return typeof value === 'string' && (AI_PROVIDERS as readonly string[]).includes(value)
}

export interface AiPrefs {
  enabled: boolean
  provider: AiProvider | null
  /** The model chosen for each provider, so switching back restores it. */
  models: Partial<Record<AiProvider, string>>
  /** Where Ollama is on this computer, in the form `normalizeOllamaAddress` gives. */
  ollamaAddress: string
  outputLanguage: 'interface' | 'article'
  /** Listen: the voice chosen for each speaking provider, and the default speed. */
  narration: NarrationPrefs
}

export interface AiModel {
  /** The provider's model id, sent back verbatim. */
  id: string
  /** Display name; the id when the provider gives none. */
  name: string
  contextTokens?: number
  /** ISO 8601, when the provider says. */
  createdAt?: string
}

export interface AiStatus {
  enabled: boolean
  provider: AiProvider | null
  model: string | null
  /** Always false for a provider that takes no key. */
  hasKey: Record<AiProvider, boolean>
  keychain: 'ok' | 'unavailable'
}

export type AiResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; error: CodedError }

export interface AiJob {
  kind: string
  args: unknown
}

export type AiJobEvent =
  | { jobId: string; type: 'delta'; text: string }
  | { jobId: string; type: 'meta'; meta: unknown }
  | { jobId: string; type: 'done'; truncated?: true }
  | { jobId: string; type: 'error'; error: CodedError }

export const MAX_MODEL_ID_LENGTH = 200

/** A provider's models. `cloudOnly`: Ollama here has models, but every chat model is a cloud one. */
export interface AiModelList {
  models: AiModel[]
  cloudOnly?: true
}

export function defaultAiPrefs(): AiPrefs {
  return {
    enabled: false,
    provider: null,
    models: {},
    ollamaAddress: DEFAULT_OLLAMA_ADDRESS,
    outputLanguage: 'interface',
    narration: { voice: {}, speed: 1 }
  }
}
