// OpenAI: List Models and the Responses API, streamed. https://platform.openai.com/docs/api-reference
import { PROVIDER_INFO } from '../../../shared/ai/providers'
import type { AiModel } from '../../../shared/ai/types'
import type { CodedError } from '../../../shared/errors'
import {
  OUT_OF_CREDIT,
  TOO_LONG,
  asString,
  httpError,
  isRecord,
  isoFrom,
  newestFirst,
  parseData
} from './shared'
import type { ProviderAdapter, StreamOutput } from './types'

const HOST = PROVIDER_INFO.openai.host

/**
 * Model ids that can't write text through the Responses API. OpenAI's list has no capability
 * flags, so this is the one place that knows which families to leave out.
 */
export const OPENAI_EXCLUDED: readonly RegExp[] = [
  /embedding/i,
  /moderation/i,
  /audio/i,
  /tts|speech/i,
  /whisper|transcribe/i,
  /realtime/i,
  /dall-e|image/i,
  /search/i,
  /^(davinci|babbage|curie|ada)/i,
  /instruct/i,
  /sora/i,
  /^ft:/i
]

/** An error code from the API's `error.code` or `error.type`, as the codes Raven shows. */
function errorFromCode(code: string | undefined, message: string): CodedError | null {
  switch (code) {
    case 'insufficient_quota':
    case 'billing_hard_limit_reached':
      return { code: 'ai-quota' }
    case 'rate_limit_exceeded':
      return { code: 'ai-rate-limit' }
    case 'invalid_api_key':
    case 'invalid_organization':
    case 'authentication_error':
      return { code: 'ai-auth' }
    case 'model_not_found':
      return { code: 'ai-model-unavailable' }
    case 'context_length_exceeded':
      return { code: 'ai-too-long' }
    case 'content_policy_violation':
    case 'content_filter':
      return { code: 'ai-refused' }
    case 'server_is_overloaded':
    case 'slow_down':
      return { code: 'ai-overloaded' }
    default:
      if (OUT_OF_CREDIT.test(message)) return { code: 'ai-quota' }
      if (TOO_LONG.test(message)) return { code: 'ai-too-long' }
      return null
  }
}

export const openai: ProviderAdapter = {
  id: 'openai',
  host: HOST,

  modelsRequest(key) {
    return {
      method: 'GET',
      url: `https://${HOST}/v1/models`,
      headers: { authorization: `Bearer ${key}` }
    }
  },

  parseModels(json) {
    const list = isRecord(json) && Array.isArray(json.data) ? json.data : []
    const models: AiModel[] = []
    for (const item of list) {
      if (!isRecord(item)) continue
      const id = asString(item.id)
      if (!id || OPENAI_EXCLUDED.some((pattern) => pattern.test(id))) continue
      models.push({ id, name: id, createdAt: isoFrom(item.created) })
    }
    // Models with no creation time can't be ordered; the rest are newest first.
    const dated = models.filter((m) => m.createdAt)
    const undated = models.filter((m) => !m.createdAt)
    return { models: [...newestFirst(dated), ...undated] }
  },

  generateRequest(key, model, req) {
    return {
      method: 'POST',
      url: `https://${HOST}/v1/responses`,
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        accept: 'text/event-stream'
      },
      body: JSON.stringify({
        model,
        instructions: req.system,
        input: req.input,
        max_output_tokens: req.maxOutputTokens,
        stream: true,
        // So OpenAI doesn't keep the response.
        store: false
      })
    }
  },

  parseEvent(event): StreamOutput {
    const data = parseData(event.data)
    if (!data) return { type: 'skip' }
    switch (data.type) {
      case 'response.output_text.delta':
        return typeof data.delta === 'string' && data.delta !== ''
          ? { type: 'text', text: data.delta }
          : { type: 'skip' }
      case 'response.completed':
        return { type: 'end' }
      case 'response.incomplete': {
        const response = isRecord(data.response) ? data.response : {}
        const details = isRecord(response.incomplete_details) ? response.incomplete_details : {}
        return details.reason === 'content_filter'
          ? { type: 'error', error: { code: 'ai-refused' } }
          : { type: 'end', truncated: true }
      }
      case 'response.refusal.done':
        return { type: 'error', error: { code: 'ai-refused' } }
      case 'response.failed': {
        const response = isRecord(data.response) ? data.response : {}
        const error = isRecord(response.error) ? response.error : {}
        return {
          type: 'error',
          error:
            errorFromCode(asString(error.code), asString(error.message) ?? '') ?? httpError(500)
        }
      }
      case 'error':
        return {
          type: 'error',
          error: errorFromCode(asString(data.code), asString(data.message) ?? '') ?? httpError(500)
        }
      default:
        return { type: 'skip' }
    }
  },

  mapError(status, body) {
    const error = isRecord(body) && isRecord(body.error) ? body.error : {}
    const message = asString(error.message) ?? ''
    const named = errorFromCode(asString(error.code) ?? asString(error.type), message)
    switch (status) {
      case 401:
      case 403:
        return { code: 'ai-auth' }
      case 404:
        return { code: 'ai-model-unavailable' }
      case 413:
        return { code: 'ai-too-long' }
      case 429:
        // The same status carries a rate limit and an empty account; the code tells them apart.
        return named?.code === 'ai-quota' ? named : { code: 'ai-rate-limit' }
      case 503:
        return { code: 'ai-overloaded' }
      case 400:
        return named?.code === 'ai-too-long' || named?.code === 'ai-model-unavailable'
          ? named
          : httpError(400)
      default:
        return httpError(status)
    }
  }
}
