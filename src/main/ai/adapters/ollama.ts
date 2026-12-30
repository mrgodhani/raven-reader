// Ollama on the reader's own computer: four requests and what their replies mean. Pure, like the
// hosted adapters. Its promise is that a model Raven says runs here does, so cloud models are left
// out of the list, refused before a job, and refused by Ollama itself (`:local`).
import { localWindow, type LocalFit } from '../../../shared/ai/budget'
import type { AiModelList } from '../../../shared/ai/types'
import type { CodedError } from '../../../shared/errors'
import {
  canChat,
  capabilitiesOf,
  chatBody,
  createChatParser,
  errorText,
  isRemote,
  isTooLong,
  parseTags
} from './ollamaFormat'
import { asNumber, asString, isRecord } from './shared'
import type { GenerateRequest, HttpRequest, StreamParser } from './types'

/** The first release whose model list says what each model can do. */
const OLDEST = [0, 30] as const

const get = (address: string, path: string): HttpRequest => ({
  method: 'GET',
  url: `${address}${path}`,
  headers: {}
})

const post = (address: string, path: string, body: string): HttpRequest => ({
  method: 'POST',
  url: `${address}${path}`,
  headers: { 'content-type': 'application/json' },
  body
})

/** The part after the model's name (`latest` in `qwen3:latest`), if it has one. */
function tagOf(model: string): string | null {
  const last = model.slice(model.lastIndexOf('/') + 1)
  const colon = last.indexOf(':')
  return colon === -1 ? null : last.slice(colon + 1)
}

/** Whether Ollama would send this name to its servers: a tag of `cloud`, or one ending `-cloud`. */
export const isCloudName = (model: string): boolean => /(^|-)cloud$/i.test(tagOf(model) ?? '')

/** The name that makes Ollama refuse a model that isn't on this computer. */
export const localName = (model: string): string =>
  `${tagOf(model) === null ? `${model}:latest` : model}:local`

export const versionRequest = (address: string): HttpRequest => get(address, '/api/version')
export const tagsRequest = (address: string): HttpRequest => get(address, '/api/tags')
// The plain name: `/api/show` describes a cloud model only when it isn't asked for a local one.
export const showRequest = (address: string, model: string): HttpRequest =>
  post(address, '/api/show', JSON.stringify({ model }))
export const chatRequest = (address: string, model: string, req: GenerateRequest): HttpRequest =>
  post(address, '/api/chat', chatBody(localName(model), req))

/** Null when this Ollama can be used; else why not. */
export function checkVersion(json: unknown): CodedError | null {
  const version = isRecord(json) ? asString(json.version) : undefined
  const parts = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version ?? '')
  if (!parts) return { code: 'ollama-not-found' }
  const [major, minor, patch] = parts.slice(1).map(Number)
  // A build from source calls itself 0.0.0.
  if (major === 0 && minor === 0 && patch === 0) return null
  const old = major < OLDEST[0] || (major === OLDEST[0] && minor < OLDEST[1])
  return old ? { code: 'ollama-outdated' } : null
}

/** The models Raven can use, or null when the reply isn't a model list. */
export function parseModels(json: unknown): AiModelList | null {
  const chat = parseTags(json)?.filter(canChat)
  if (!chat) return null
  const here = chat.filter((m) => !m.remote && !isCloudName(m.name))
  const models = here
    // Ollama would read this tag as its own `:local` suffix.
    .filter((m) => tagOf(m.name)?.toLowerCase() !== 'local')
    .map(({ name }) => ({ id: name, name }))
  return chat.length > 0 && here.length === 0 ? { models, cloudOnly: true } : { models }
}

/** What the model can take, or why it can't be used. */
export function parseShow(json: unknown): LocalFit | CodedError {
  if (!isRecord(json)) return { code: 'ollama-failed' }
  if (isRemote(json)) return { code: 'ollama-cloud-model' }
  const info = isRecord(json.model_info) ? json.model_info : {}
  const architecture = asString(info['general.architecture'])
  const max = architecture ? asNumber(info[`${architecture}.context_length`]) : undefined
  return {
    window: localWindow(max),
    thinking: capabilitiesOf(json)?.includes('thinking') ?? false
  }
}

const textError = (text: string): CodedError =>
  isTooLong(text) ? { code: 'ai-too-long' } : { code: 'ollama-failed' }

/** An error status from `/api/show` or `/api/chat`. */
export function mapError(status: number, body: unknown): CodedError {
  if (status === 400) return textError(errorText(body))
  if (status === 404) return { code: 'ai-model-unavailable' }
  if (status === 503) return { code: 'ai-overloaded' }
  return { code: 'ollama-failed' }
}

export const createParser = (): StreamParser => createChatParser(textError)
