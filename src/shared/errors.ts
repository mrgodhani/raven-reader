// Errors cross the bridge and the library as codes from this one closed list, never as
// sentences, so they can be shown in whatever language the interface is in when they're read.
import { msg, type Message } from './i18n/translate'

export const ERROR_CODES = [
  /** The site took too long to answer. */
  'timeout',
  /** The site kept redirecting. */
  'too-many-redirects',
  /** The address is on the reader's own network, and the reader didn't type it. */
  'private-network',
  /** The address isn't an http(s) address. */
  'not-web-address',
  /** An OPML entry says it's a feed but gives no address. */
  'no-feed-address',
  /** The site answered with an HTTP error status (carries `status`). */
  'http',
  /** The site puts a human check (a JavaScript challenge) in front of its pages. */
  'human-check',
  /** The site answered, but not with a feed. */
  'not-a-feed',
  /** The site couldn't be reached at all (DNS, connection, TLS, …). */
  'network',
  /** Raven's own check broke before it got an answer. */
  'check-failed',
  /** Fetching was asked for outside the desktop app. */
  'needs-desktop',
  /** The check worked but Raven couldn't record what it found. */
  'save-failed',
  /** The page loaded, but no article text could be found in it. */
  'no-article',
  /** The address answered with something other than a web page. */
  'not-a-page',
  /** The page is too large to read. */
  'too-large',
  /** A job was asked for while AI is off. */
  'ai-off',
  /** The active AI provider has no saved key. */
  'ai-no-key',
  /** The AI provider rejected the key. */
  'ai-auth',
  /** The AI account is out of credit or over a spending limit. */
  'ai-quota',
  /** Too many requests to the AI provider (a 429 that isn't quota). */
  'ai-rate-limit',
  /** The AI provider is busy. */
  'ai-overloaded',
  /** The input is longer than the model accepts. */
  'ai-too-long',
  /** The provider or model declined the request or blocked the answer. */
  'ai-refused',
  /** The model doesn't exist, or this reader can't use it. */
  'ai-model-unavailable',
  /** The model finished without writing any text. */
  'ai-empty',
  /** Nothing answers at the address saved for Ollama. */
  'ollama-unreachable',
  /** Something answers at the address saved for Ollama, but it isn't Ollama. */
  'ollama-not-found',
  /** This Ollama is older than the oldest version Raven can use. */
  'ollama-outdated',
  /** The model chosen for this computer runs on Ollama's servers instead. */
  'ollama-cloud-model',
  /** Ollama stopped before it finished: often too little memory for the model. */
  'ollama-failed',
  /** Ollama took too long to load the model or to write. */
  'ollama-timeout',
  /** The OS keychain can't encrypt, so a key wasn't saved. */
  'keychain-unavailable',
  /** The sync service didn't accept the account's sign-in details. */
  'sync-auth',
  /** The sync service asked Raven to slow down. */
  'sync-rate-limit',
  /** The sync service had a problem on its side (a 5xx). */
  'sync-server',
  /** The sync service answered with something Raven couldn't understand. */
  'sync-bad-response',
  /** Nothing at the address speaks the service's protocol (a 404, or a page that isn't the API). */
  'sync-not-found',
  /** The sync service couldn't add a feed: it can't read it, or has it under another address. */
  'sync-feed-refused',
  /** The sync service can't use a folder name. */
  'sync-folder-name',
  /** The sync account already has a folder with that name. */
  'sync-folder-exists',
  /** The sync service kept a folder that was to be deleted or renamed, or it still has feeds. */
  'sync-folder-kept',
  /** A feed to be moved is in folders the reader wasn't asked about. */
  'sync-folders-changed',
  /** The sync service accepted a change, but its list shows it wasn't made. */
  'sync-not-applied',
  /** The proxy the reader chose couldn't be reached (refused, reset or timed out). */
  'proxy-unreachable',
  /** The proxy refused the sign-in (a 407, or SOCKS5 authentication refused). */
  'proxy-auth',
  /** A proxy is wanted but the settings can't be used (no host or port, or an answer Raven can't run). */
  'proxy-config',
  /** A downloaded update failed its hash or code-signature check, so it wasn't installed. */
  'update-signature',
  /** The update couldn't be written (no disk space, or no permission where Raven is installed). */
  'update-disk',
  /** The update failed for any other reason. */
  'update-failed',
  /** The chosen AI provider can't read aloud. */
  'speech-unsupported',
  /** The article has no text to read aloud. */
  'no-text'
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]

/** An error as data: a code, plus the status for `http` and only for `http`. */
export type CodedError =
  | { readonly code: 'http'; readonly status: number }
  | { readonly code: Exclude<ErrorCode, 'http'>; readonly status?: never }

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value)
}

export function isHttpStatus(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 100 && (value as number) <= 599
}

/** The form stored in `Feed.lastError`: `timeout`, or `http:404`. */
export function encodeError(error: CodedError): string {
  return error.code === 'http' ? `http:${error.status}` : error.code
}

const STORED_HTTP = /^http:(\d{3})$/

/**
 * Reads a stored `lastError` back. Anything that isn't exactly what `encodeError` writes, such
 * as a sentence stored before errors were codes, is null, so the caller can show it as it is.
 */
export function decodeError(stored: string): CodedError | null {
  if (typeof stored !== 'string') return null
  const http = STORED_HTTP.exec(stored)
  if (http) {
    const status = Number(http[1])
    return isHttpStatus(status) ? { code: 'http', status } : null
  }
  return isErrorCode(stored) && stored !== 'http' ? { code: stored } : null
}

/** The catalog message for an error. The status goes in as text: numbers stay untranslated. */
export function errorMessage(error: CodedError): Message {
  return error.code === 'http'
    ? msg('errors.http', { status: String(error.status) })
    : msg(`errors.${error.code}`)
}
