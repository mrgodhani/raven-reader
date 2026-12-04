// Gemini: models.list and streamGenerateContent (alt=sse). https://ai.google.dev/api
import { PROVIDER_INFO } from '../../../shared/ai/providers'
import type { AiModel } from '../../../shared/ai/types'
import type { CodedError } from '../../../shared/errors'
import { TOO_LONG, asNumber, asString, httpError, isRecord, parseData, type Json } from './shared'
import type { ProviderAdapter, StreamOutput, StreamStep } from './types'

const HOST = PROVIDER_INFO.gemini.host

const headers = (key: string): Record<string, string> => ({ 'x-goog-api-key': key })

/** Families that can't write text for a reader, by name. */
const EXCLUDED_FAMILY = /embed|image|audio|tts|live|imagen|veo|aqa|robotics|lyria/i

const REFUSAL_FINISH = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'])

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

  mapError: errorFrom
}
