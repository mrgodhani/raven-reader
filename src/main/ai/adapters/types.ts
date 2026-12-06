// One strategy per provider. Pure: no network, no keychain, so each is tested on fixtures.
import type { CodedError } from '../../../shared/errors'
import type { AiModel, AiProvider } from '../../../shared/ai/types'

export interface HttpRequest {
  method: 'GET' | 'POST'
  url: string
  headers: Record<string, string>
  body?: string
}

export interface SseEvent {
  event?: string
  data: string
}

export interface GenerateRequest {
  system: string
  input: string
  maxOutputTokens: number
}

export type StreamStep =
  | { type: 'text'; text: string }
  | { type: 'end'; truncated?: true }
  | { type: 'error'; error: CodedError }
  | { type: 'skip' }

/** One event can carry text and the reason it stopped together, so an adapter may return both. */
export type StreamOutput = StreamStep | readonly StreamStep[]

export interface ProviderAdapter {
  readonly id: AiProvider
  /** The only host this adapter may reach; the transport enforces it. */
  readonly host: string
  modelsRequest(key: string, page?: string): HttpRequest
  parseModels(json: unknown): { models: AiModel[]; nextPage?: string }
  generateRequest(key: string, model: string, req: GenerateRequest): HttpRequest
  /** One server-sent event in; text, the end, or a coded error out. */
  parseEvent(event: SseEvent): StreamOutput
  mapError(status: number, body: unknown): CodedError
  /** A cheap authenticated call that proves the key works (OpenRouter: GET /api/v1/key); others list models. */
  keyCheckRequest?(key: string): HttpRequest
}
