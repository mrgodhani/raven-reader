// The AI-providers contracts, shared by the main process, the preload bridge and the renderer.
import type { CodedError } from '../errors'
import type { NarrationPrefs } from './narration'

export const AI_PROVIDERS = ['anthropic', 'gemini', 'openai', 'openrouter'] as const
export type AiProvider = (typeof AI_PROVIDERS)[number]

export function isAiProvider(value: unknown): value is AiProvider {
  return typeof value === 'string' && (AI_PROVIDERS as readonly string[]).includes(value)
}

export interface AiPrefs {
  enabled: boolean
  provider: AiProvider | null
  /** The model chosen for each provider, so switching back restores it. */
  models: Partial<Record<AiProvider, string>>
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

export function defaultAiPrefs(): AiPrefs {
  return {
    enabled: false,
    provider: null,
    models: {},
    outputLanguage: 'interface',
    narration: { voice: {}, speed: 1 }
  }
}
