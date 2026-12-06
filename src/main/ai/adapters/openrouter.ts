// OpenRouter: the key-scoped model list, the key check, and chat completions, streamed.
// https://openrouter.ai/docs/api-reference
import { PROVIDER_INFO } from '../../../shared/ai/providers'
import type { AiModel } from '../../../shared/ai/types'
import type { CodedError } from '../../../shared/errors'
import {
  TOO_LONG,
  asNumber,
  asString,
  httpError,
  isRecord,
  isoFrom,
  newestFirst,
  parseData,
  type Json
} from './shared'
import type { ProviderAdapter, StreamOutput, StreamStep } from './types'

const HOST = PROVIDER_INFO.openrouter.host

const headers = (key: string): Record<string, string> => ({ authorization: `Bearer ${key}` })

function errorFrom(status: number, body: unknown): CodedError {
  const error = isRecord(body) && isRecord(body.error) ? body.error : {}
  const message = asString(error.message) ?? ''
  switch (status) {
    case 400:
      return TOO_LONG.test(message) ? { code: 'ai-too-long' } : httpError(400)
    case 401:
      return { code: 'ai-auth' }
    case 402:
      return { code: 'ai-quota' }
    case 403: {
      // A 403 is the moderation check on the input, or the key lacking permission.
      const metadata = isRecord(error.metadata) ? error.metadata : {}
      const moderated =
        'reasons' in metadata || 'flagged_input' in metadata || /moderat|flagged/i.test(message)
      return moderated ? { code: 'ai-refused' } : { code: 'ai-auth' }
    }
    case 404:
      return { code: 'ai-model-unavailable' }
    case 408:
      return { code: 'timeout' }
    case 413:
      return { code: 'ai-too-long' }
    case 429:
      return { code: 'ai-rate-limit' }
    case 502:
    case 503:
      return { code: 'ai-overloaded' }
    default:
      return httpError(status)
  }
}

export const openrouter: ProviderAdapter = {
  id: 'openrouter',
  host: HOST,

  modelsRequest(key) {
    // The list filtered by this reader's own provider and privacy settings; text output by default.
    return { method: 'GET', url: `https://${HOST}/api/v1/models/user`, headers: headers(key) }
  },

  keyCheckRequest(key) {
    return { method: 'GET', url: `https://${HOST}/api/v1/key`, headers: headers(key) }
  },

  parseModels(json) {
    const list = isRecord(json) && Array.isArray(json.data) ? json.data : []
    const models: AiModel[] = []
    for (const item of list) {
      if (!isRecord(item)) continue
      const id = asString(item.id)
      if (!id) continue
      const architecture = isRecord(item.architecture) ? item.architecture : {}
      const outputs = architecture.output_modalities
      if (Array.isArray(outputs) && !outputs.includes('text')) continue
      models.push({
        id,
        name: asString(item.name) || id,
        contextTokens: asNumber(item.context_length),
        createdAt: isoFrom(item.created)
      })
    }
    return { models: newestFirst(models) }
  },

  generateRequest(key, model, req) {
    // No HTTP-Referer or X-Title: they would announce Raven to a third party for nothing.
    return {
      method: 'POST',
      url: `https://${HOST}/api/v1/chat/completions`,
      headers: {
        ...headers(key),
        'content-type': 'application/json',
        accept: 'text/event-stream'
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.input }
        ],
        max_tokens: req.maxOutputTokens,
        stream: true
      })
    }
  },

  parseEvent(event): StreamOutput {
    if (event.data === '[DONE]') return { type: 'end' }
    const data = parseData(event.data)
    if (!data) return { type: 'skip' }
    // A failure after the response began arrives as a top-level error on a chunk.
    if (isRecord(data.error)) {
      const code = typeof data.error.code === 'number' ? data.error.code : 502
      return { type: 'error', error: errorFrom(code, data) }
    }
    const choice: Json | null =
      Array.isArray(data.choices) && isRecord(data.choices[0]) ? data.choices[0] : null
    if (!choice) return { type: 'skip' }

    const steps: StreamStep[] = []
    const delta = isRecord(choice.delta) ? choice.delta : {}
    if (typeof delta.content === 'string' && delta.content !== '') {
      steps.push({ type: 'text', text: delta.content })
    }
    switch (choice.finish_reason) {
      case 'length':
        steps.push({ type: 'end', truncated: true })
        break
      case 'content_filter':
        steps.push({ type: 'error', error: { code: 'ai-refused' } })
        break
      case 'stop':
        steps.push({ type: 'end' })
        break
      default:
        break
    }
    return steps.length === 0 ? { type: 'skip' } : steps
  },

  mapError: errorFrom
}
