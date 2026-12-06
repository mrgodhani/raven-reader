// Anthropic: Messages API, streamed. https://docs.anthropic.com/en/api/messages-streaming
import { PROVIDER_INFO } from '../../../shared/ai/providers'
import type { AiModel } from '../../../shared/ai/types'
import type { CodedError } from '../../../shared/errors'
import {
  OUT_OF_CREDIT,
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
import type { ProviderAdapter, StreamOutput } from './types'

const HOST = PROVIDER_INFO.anthropic.host
const VERSION = '2023-06-01'

const headers = (key: string): Record<string, string> => ({
  'x-api-key': key,
  'anthropic-version': VERSION
})

function errorOf(type: string | undefined, message: string, details?: Json): CodedError {
  switch (type) {
    case 'authentication_error':
    case 'permission_error':
      return { code: 'ai-auth' }
    case 'billing_error':
      return { code: 'ai-quota' }
    case 'not_found_error':
      return { code: 'ai-model-unavailable' }
    case 'request_too_large':
      return { code: 'ai-too-long' }
    case 'overloaded_error':
      return { code: 'ai-overloaded' }
    case 'timeout_error':
      return { code: 'timeout' }
    case 'rate_limit_error':
      return asString(details?.error_code) === 'enforced_spend_limit_reached' ||
        OUT_OF_CREDIT.test(message)
        ? { code: 'ai-quota' }
        : { code: 'ai-rate-limit' }
    case 'invalid_request_error':
      if (OUT_OF_CREDIT.test(message)) return { code: 'ai-quota' }
      if (TOO_LONG.test(message)) return { code: 'ai-too-long' }
      return httpError(400)
    default:
      return httpError(500)
  }
}

export const anthropic: ProviderAdapter = {
  id: 'anthropic',
  host: HOST,

  modelsRequest(key, page) {
    const query = new URLSearchParams({ limit: '1000' })
    if (page) query.set('after_id', page)
    return { method: 'GET', url: `https://${HOST}/v1/models?${query}`, headers: headers(key) }
  },

  parseModels(json) {
    const list = isRecord(json) && Array.isArray(json.data) ? json.data : []
    const models: AiModel[] = []
    for (const item of list) {
      if (!isRecord(item)) continue
      const id = asString(item.id)
      if (!id) continue
      // A model that is deprecated or retired is hidden: it is closed to new users or gone.
      const lifecycle = asString(item.lifecycle)
      if (lifecycle !== undefined && lifecycle !== 'active') continue
      if (typeof item.deprecated_at === 'string') continue
      models.push({
        id,
        name: asString(item.display_name) || id,
        contextTokens: asNumber(item.max_input_tokens),
        createdAt: isoFrom(item.created_at)
      })
    }
    const next =
      isRecord(json) && json.has_more === true && typeof json.last_id === 'string'
        ? json.last_id
        : undefined
    return { models: newestFirst(models), nextPage: next }
  },

  generateRequest(key, model, req) {
    return {
      method: 'POST',
      url: `https://${HOST}/v1/messages`,
      headers: {
        ...headers(key),
        'content-type': 'application/json',
        accept: 'text/event-stream'
      },
      body: JSON.stringify({
        model,
        max_tokens: req.maxOutputTokens,
        system: req.system,
        messages: [{ role: 'user', content: req.input }],
        stream: true
      })
    }
  },

  parseEvent(event): StreamOutput {
    const data = parseData(event.data)
    if (!data) return { type: 'skip' }
    switch (data.type) {
      case 'content_block_delta': {
        const delta = isRecord(data.delta) ? data.delta : {}
        return delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text !== ''
          ? { type: 'text', text: delta.text }
          : { type: 'skip' }
      }
      case 'message_delta': {
        const delta = isRecord(data.delta) ? data.delta : {}
        if (delta.stop_reason === 'refusal') return { type: 'error', error: { code: 'ai-refused' } }
        if (
          delta.stop_reason === 'max_tokens' ||
          delta.stop_reason === 'model_context_window_exceeded'
        ) {
          return { type: 'end', truncated: true }
        }
        return { type: 'skip' }
      }
      case 'message_stop':
        return { type: 'end' }
      case 'error': {
        const error = isRecord(data.error) ? data.error : {}
        const details = isRecord(error.details) ? error.details : undefined
        return {
          type: 'error',
          error: errorOf(asString(error.type), asString(error.message) ?? '', details)
        }
      }
      default:
        return { type: 'skip' }
    }
  },

  mapError(status, body) {
    const error = isRecord(body) && isRecord(body.error) ? body.error : {}
    const message = asString(error.message) ?? ''
    const details = isRecord(error.details) ? error.details : undefined
    switch (status) {
      case 400:
        return errorOf('invalid_request_error', message, details)
      case 401:
      case 403:
        return { code: 'ai-auth' }
      case 402:
        return { code: 'ai-quota' }
      case 404:
        return { code: 'ai-model-unavailable' }
      case 413:
        return { code: 'ai-too-long' }
      case 429:
        return errorOf('rate_limit_error', message, details)
      case 503:
      case 529:
        return { code: 'ai-overloaded' }
      default:
        return httpError(status)
    }
  }
}
