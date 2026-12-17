// Gemini: models.list, streamGenerateContent (alt=sse) and speech through the Interactions API.
// https://ai.google.dev/api
import { PROVIDER_INFO } from '../../../shared/ai/providers'
import type { AiModel } from '../../../shared/ai/types'
import { wavSeconds } from '../../../shared/ai/wav'
import type { CodedError } from '../../../shared/errors'
import { TOO_LONG, asNumber, asString, httpError, isRecord, parseData, type Json } from './shared'
import type { ProviderAdapter, SpeechResult, StreamOutput, StreamStep } from './types'

const HOST = PROVIDER_INFO.gemini.host

const headers = (key: string): Record<string, string> => ({ 'x-goog-api-key': key })

/** Families that can't write text for a reader, by name. */
const EXCLUDED_FAMILY = /embed|image|audio|tts|live|imagen|veo|aqa|robotics|lyria/i

const REFUSAL_FINISH = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'])

/** The largest audio reply accepted, decoded, and the base64 length that holds it. */
const MAX_AUDIO_BYTES = 16 * 1024 * 1024
const MAX_AUDIO_BASE64 = Math.ceil(MAX_AUDIO_BYTES / 3) * 4
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/
const MIN_SPEECH_SECONDS = 1

const noAudio = (): SpeechResult => ({ ok: false, error: { code: 'ai-empty' } })

/** The `data` of the first audio item in a model_output step, if there is one. */
function firstAudio(json: unknown): unknown {
  if (!isRecord(json) || !Array.isArray(json.steps)) return undefined
  for (const step of json.steps) {
    if (!isRecord(step) || step.type !== 'model_output' || !Array.isArray(step.content)) continue
    for (const item of step.content) {
      if (isRecord(item) && item.type === 'audio') return item.data
    }
  }
  return undefined
}

/** Standard, padded, canonical base64 only: no whitespace, URL-safe letters or stray bits. */
function decodeBase64(data: unknown): Uint8Array | null {
  if (typeof data !== 'string' || data.length === 0 || data.length > MAX_AUDIO_BASE64) return null
  if (data.length % 4 !== 0 || !BASE64.test(data)) return null
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length > MAX_AUDIO_BYTES || bytes.toString('base64') !== data) return null
  // A copy, so the result never shares Node's buffer pool and crosses IPC as a plain Uint8Array.
  return new Uint8Array(bytes)
}

function errorFrom(status: number, body: unknown): CodedError {
  const error = isRecord(body) && isRecord(body.error) ? body.error : {}
  const message = asString(error.message) ?? ''
  const state = asString(error.status)
  const details = JSON.stringify(Array.isArray(error.details) ? error.details : [])
  switch (status) {
    case 400:
      if (/API_KEY_INVALID/.test(details) || /API key not valid/i.test(message)) {
        return { code: 'ai-auth' }
      }
      if (TOO_LONG.test(message)) return { code: 'ai-too-long' }
      return httpError(400)
    case 401:
    case 403:
      return { code: 'ai-auth' }
    case 404:
      return { code: 'ai-model-unavailable' }
    case 413:
      return { code: 'ai-too-long' }
    case 429:
      // A daily limit is the account's, and won't clear by waiting a moment.
      return /PerDay/i.test(details) ? { code: 'ai-quota' } : { code: 'ai-rate-limit' }
    case 503:
      return { code: 'ai-overloaded' }
    default:
      if (state === 'UNAVAILABLE') return { code: 'ai-overloaded' }
      return httpError(status)
  }
}

export const gemini: ProviderAdapter = {
  id: 'gemini',
  host: HOST,

  modelsRequest(key, page) {
    const query = new URLSearchParams({ pageSize: '1000' })
    if (page) query.set('pageToken', page)
    return { method: 'GET', url: `https://${HOST}/v1beta/models?${query}`, headers: headers(key) }
  },

  parseModels(json) {
    const list = isRecord(json) && Array.isArray(json.models) ? json.models : []
    const models: AiModel[] = []
    for (const item of list) {
      if (!isRecord(item)) continue
      const resource = asString(item.name)
      if (!resource) continue
      const methods = Array.isArray(item.supportedGenerationMethods)
        ? item.supportedGenerationMethods
        : []
      if (!methods.includes('generateContent')) continue
      // The id is the part after "models/", which is how the generate URL names it.
      const id = resource.replace(/^models\//, '')
      if (!id || EXCLUDED_FAMILY.test(id)) continue
      models.push({
        id,
        name: asString(item.displayName) || id,
        contextTokens: asNumber(item.inputTokenLimit)
      })
    }
    const next =
      isRecord(json) && typeof json.nextPageToken === 'string' && json.nextPageToken !== ''
        ? json.nextPageToken
        : undefined
    return { models, nextPage: next }
  },

  generateRequest(key, model, req) {
    return {
      method: 'POST',
      url: `https://${HOST}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      headers: { ...headers(key), 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.input }] }],
        generationConfig: { maxOutputTokens: req.maxOutputTokens }
      })
    }
  },

  parseEvent(event): StreamOutput {
    const data = parseData(event.data)
    if (!data) return { type: 'skip' }
    if (isRecord(data.error)) {
      const code = typeof data.error.code === 'number' ? data.error.code : 500
      return { type: 'error', error: errorFrom(code, data) }
    }
    const feedback = isRecord(data.promptFeedback) ? data.promptFeedback : {}
    const blocked = asString(feedback.blockReason)
    if (blocked && blocked !== 'BLOCK_REASON_UNSPECIFIED') {
      return { type: 'error', error: { code: 'ai-refused' } }
    }
    const candidate =
      Array.isArray(data.candidates) && isRecord(data.candidates[0]) ? data.candidates[0] : null
    if (!candidate) return { type: 'skip' }

    const steps: StreamStep[] = []
    const content = isRecord(candidate.content) ? candidate.content : {}
    const parts: Json[] = Array.isArray(content.parts) ? content.parts.filter(isRecord) : []
    // A "thought" part is the model's summary of its reasoning, not the answer.
    const text = parts
      .filter((p) => p.thought !== true && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('')
    if (text !== '') steps.push({ type: 'text', text })

    const finish = asString(candidate.finishReason)
    if (finish && REFUSAL_FINISH.has(finish)) {
      steps.push({ type: 'error', error: { code: 'ai-refused' } })
    } else if (finish === 'MAX_TOKENS') {
      steps.push({ type: 'end', truncated: true })
    } else if (finish === 'STOP') {
      steps.push({ type: 'end' })
    }
    return steps.length === 0 ? { type: 'skip' } : steps
  },

  mapError: errorFrom,

  speechRequest(key, model, req) {
    return {
      method: 'POST',
      url: `https://${HOST}/v1beta/interactions`,
      headers: { ...headers(key), 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        input: [{ type: 'user_input', content: [{ type: 'text', text: req.text }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: req.voice }] }
      })
    }
  },

  parseSpeech(json): SpeechResult {
    try {
      const wav = decodeBase64(firstAudio(json))
      if (!wav) return noAudio()
      const seconds = wavSeconds(wav)
      return seconds !== null && seconds >= MIN_SPEECH_SECONDS ? { ok: true, wav } : noAudio()
    } catch {
      return noAudio()
    }
  }
}
