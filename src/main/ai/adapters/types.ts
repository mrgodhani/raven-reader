// One strategy per provider. Pure: no network, no keychain, so each is tested on fixtures.
import type { CodedError } from '../../../shared/errors'
import type { AiModel, HostedProvider } from '../../../shared/ai/types'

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
  /** The context to ask a model on this computer for. Hosted providers have none to set. */
  contextTokens?: number
}

/** One chunk of text to speak, in one voice. */
export interface SpeechRequest {
  text: string
  voice: string
}

export type SpeechResult = { ok: true; wav: Uint8Array } | { ok: false; error: CodedError }

export type StreamStep =
  | { type: 'text'; text: string }
  | { type: 'end'; truncated?: true }
  | { type: 'error'; error: CodedError }
  | { type: 'skip' }

/** One event can carry text and the reason it stopped together, so an adapter may return both. */
export type StreamOutput = StreamStep | readonly StreamStep[]

export type StreamParser = (event: SseEvent) => StreamOutput

/** A hosted provider. Ollama on this computer has its own module (`ollama.ts`). */
export interface ProviderAdapter {
  readonly id: HostedProvider
  /** The only host this adapter may reach; the transport enforces it. */
  readonly host: string
  modelsRequest(key: string, page?: string): HttpRequest
  parseModels(json: unknown): { models: AiModel[]; nextPage?: string }
  generateRequest(key: string, model: string, req: GenerateRequest): HttpRequest
  /** One server-sent event in; text, the end, or a coded error out. */
  parseEvent: StreamParser
  /** How the stream is written: server-sent events unless it says otherwise. */
  readonly streamFormat?: 'sse' | 'ndjson'
  /** A parser with a memory, made for each request and used in place of `parseEvent`. */
  createParser?(): StreamParser
  /** The stream always says when it has finished, so one that just closes was cut off. */
  readonly saysWhenDone?: true
  mapError(status: number, body: unknown): CodedError
  /** A cheap authenticated call that proves the key works (OpenRouter: GET /api/v1/key); others list models. */
  keyCheckRequest?(key: string): HttpRequest
  /** Whether an error status on the key check still means the key was accepted. */
  keyAcceptedDespite?(status: number): boolean
  /** Text to speech, for a provider that can speak (see SPEECH_FACTS). The key goes in a header only. */
  speechRequest?(key: string, model: string, req: SpeechRequest): HttpRequest
  /** The reply's audio as a 24 kHz mono 16-bit WAV, or `ai-empty`. Total: it never throws. */
  parseSpeech?(json: unknown): SpeechResult
}
