// Ollama's own message format, the same on the reader's computer and on ollama.com: the model list,
// the chat request and its newline-delimited reply. https://docs.ollama.com/api
import type { CodedError } from '../../../shared/errors'
import { asString, isRecord, parseData, type Json } from './shared'
import type { GenerateRequest, StreamParser, StreamStep } from './types'

/** The body of a chat request. It always asks Ollama to refuse a long prompt, never to trim it. */
export function chatBody(model: string, req: GenerateRequest): string {
  return JSON.stringify({
    model,
    messages: [
      { role: 'system', content: req.system },
      { role: 'user', content: req.input }
    ],
    stream: true,
    think: false,
    truncate: false,
    shift: false,
    options: {
      num_predict: req.maxOutputTokens,
      ...(req.contextTokens === undefined ? {} : { num_ctx: req.contextTokens })
    }
  })
}

/** One row of `/api/tags`. */
export interface ListedModel {
  name: string
  /** Undefined when the list doesn't say. */
  capabilities: string[] | undefined
  remote: boolean
}

/** Whether a model's record says it runs on Ollama's servers. */
export const isRemote = (row: Json): boolean => Boolean(row.remote_host || row.remote_model)

export const capabilitiesOf = (row: Json): string[] | undefined =>
  Array.isArray(row.capabilities)
    ? row.capabilities.filter((c): c is string => typeof c === 'string')
    : undefined

/** The rows of `/api/tags`, or null when the reply isn't a model list. */
export function parseTags(json: unknown): ListedModel[] | null {
  if (!isRecord(json)) return null
  // A Go server writes an empty list as null in places.
  if (json.models === null) return []
  if (!Array.isArray(json.models)) return null
  const models: ListedModel[] = []
  for (const row of json.models) {
    const name = isRecord(row) ? asString(row.name) || asString(row.model) : undefined
    if (!name) continue
    models.push({ name, capabilities: capabilitiesOf(row), remote: isRemote(row) })
  }
  return models
}

/** The chat models of a list; one whose abilities aren't given counts. */
export const canChat = (model: ListedModel): boolean =>
  model.capabilities === undefined || model.capabilities.includes('completion')

/** Ollama's own words from an error reply. Only used to pick a code, never shown. */
export const errorText = (body: unknown): string =>
  typeof body === 'string' ? body : isRecord(body) ? (asString(body.error) ?? '') : ''

/** The three ways Ollama and its runners say the prompt doesn't fit the context. */
export const isTooLong = (text: string): boolean =>
  /exceed_context_size_error|exceeds the available context size|longer than the context length|maximum context length/i.test(
    text
  )

const OPEN = '<think>'
const CLOSE = '</think>'

/**
 * Drops a `<think>…</think>` block that opens an answer: some models write their thinking as text.
 * One that is never closed is all thinking, so nothing is left. Text later on is never touched.
 */
function thinkingFilter(): { push(text: string): string; rest(): string } {
  let state: 'start' | 'inside' | 'gap' | 'text' = 'start'
  let held = ''
  return {
    push(text) {
      if (state === 'text') return text
      held += text
      if (state === 'start') {
        const seen = held.trimStart()
        if (seen.startsWith(OPEN)) {
          state = 'inside'
          held = seen.slice(OPEN.length)
        } else if (OPEN.startsWith(seen)) return ''
        else state = 'text'
      }
      if (state === 'inside') {
        const end = held.indexOf(CLOSE)
        if (end === -1) {
          // Keep only what could be the start of the closing tag.
          held = held.slice(-(CLOSE.length - 1))
          return ''
        }
        state = 'gap'
        held = held.slice(end + CLOSE.length)
      }
      if (state === 'gap') {
        held = held.trimStart()
        if (held === '') return ''
        state = 'text'
      }
      const out = held
      held = ''
      return out
    },
    // White space alone is no answer.
    rest: () => (state === 'start' && held.trim() !== '' ? held : '')
  }
}

/**
 * Reads one chat reply, a line at a time. Only a line with `done: true` ends it; `onError` names
 * the code for an error line, which can arrive after the answer has begun.
 */
export function createChatParser(onError: (text: string) => CodedError): StreamParser {
  const filter = thinkingFilter()
  return (event) => {
    const line = parseData(event.data)
    if (!line) return { type: 'skip' }
    if (line.error !== undefined) return { type: 'error', error: onError(errorText(line)) }
    const message = isRecord(line.message) ? line.message : {}
    // `message.thinking` is the model's reasoning, which Raven neither shows nor keeps.
    let text = filter.push(asString(message.content) ?? '')
    if (line.done === true) text += filter.rest()
    const steps: StreamStep[] = text === '' ? [] : [{ type: 'text', text }]
    if (line.done === true)
      steps.push(line.done_reason === 'length' ? { type: 'end', truncated: true } : { type: 'end' })
    return steps.length === 0 ? { type: 'skip' } : steps
  }
}
