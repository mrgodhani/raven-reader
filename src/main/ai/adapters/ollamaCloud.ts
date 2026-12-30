// Ollama Cloud: Ollama's hosted models at ollama.com, on the reader's key. A hosted provider like
// the others, in Ollama's own format. https://docs.ollama.com/cloud/api
import { PROVIDER_INFO } from '../../../shared/ai/providers'
import type { CodedError } from '../../../shared/errors'
import {
  canChat,
  chatBody,
  createChatParser,
  errorText,
  isTooLong,
  parseTags
} from './ollamaFormat'
import { httpError } from './shared'
import type { HttpRequest, ProviderAdapter } from './types'

const HOST = PROVIDER_INFO['ollama-cloud'].host

const get = (path: string, key: string): HttpRequest => ({
  method: 'GET',
  url: `https://${HOST}${path}`,
  headers: { authorization: `Bearer ${key}` }
})

function errorFrom(status: number, body: unknown): CodedError {
  switch (status) {
    case 400:
      return isTooLong(errorText(body)) ? { code: 'ai-too-long' } : httpError(400)
    case 401:
      return { code: 'ai-auth' }
    case 402:
      return { code: 'ai-quota' }
    case 403:
    case 404:
      return { code: 'ai-model-unavailable' }
    case 413:
      return { code: 'ai-too-long' }
    case 429:
      return { code: 'ai-rate-limit' }
    case 500:
    case 502:
    case 503:
      return { code: 'ai-overloaded' }
    default:
      return httpError(status)
  }
}

const lineError = (text: string): CodedError =>
  isTooLong(text) ? { code: 'ai-too-long' } : { code: 'ai-overloaded' }

export const ollamaCloud: ProviderAdapter = {
  id: 'ollama-cloud',
  host: HOST,
  streamFormat: 'ndjson',
  saysWhenDone: true,

  // The model list is public and answers any key, so the balance (which is not read) checks it.
  keyCheckRequest: (key) => get('/api/balance', key),
  // Only a 401 is about the key: a plan with no balance to show must not refuse a good one.
  keyAcceptedDespite: (status) => status === 402 || status === 403 || status === 404,

  modelsRequest: (key) => get('/api/tags', key),

  parseModels(json) {
    const models = (parseTags(json) ?? []).filter(canChat)
    return {
      models: models
        .map(({ name }) => ({ id: name, name }))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    }
  },

  generateRequest(key, model, req) {
    const { url, headers } = get('/api/chat', key)
    return {
      method: 'POST',
      url,
      headers: { ...headers, 'content-type': 'application/json' },
      body: chatBody(model, req)
    }
  },

  createParser: () => createChatParser(lineError),
  parseEvent: (event) => createChatParser(lineError)(event),
  mapError: errorFrom
}
