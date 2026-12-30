// The transport to Ollama on this computer: plain http to a loopback address and four fixed paths,
// always direct (never the reader's proxy), with time limits that allow for a model being loaded.
// It shares the hosted transport's machinery but neither can reach the other's servers.
import { isLoopbackHostname } from '../../shared/ai/ollamaAddress'
import {
  TransportFailure,
  buildTransport,
  type Transport,
  type TransportLimits,
  type TransportOptions
} from './transport'

const PATHS: ReadonlySet<string> = new Set(['/api/version', '/api/tags', '/api/show', '/api/chat'])

export const LOCAL_LIMITS: TransportLimits = {
  connectMs: 10_000,
  // Ollama answers nothing until the model is loaded, which can take minutes on a slow disk.
  firstEventMs: 5 * 60_000,
  idleMs: 2 * 60_000,
  totalMs: 30 * 60_000,
  jsonMs: 30_000,
  // Every token arrives in an envelope of its own, so a stream is many times its text.
  maxStreamBytes: 8 * 1024 * 1024,
  maxJsonBytes: 8 * 1024 * 1024
}

export function assertLocal(rawUrl: string): void {
  const url = URL.canParse(rawUrl) ? new URL(rawUrl) : null
  if (
    url?.protocol !== 'http:' ||
    !isLoopbackHostname(url.hostname) ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    !PATHS.has(url.pathname)
  ) {
    throw new TransportFailure({ code: 'not-web-address' })
  }
}

export function createLocalTransport(options: TransportOptions = {}): Transport {
  return buildTransport(options, {
    limits: LOCAL_LIMITS,
    assert: assertLocal,
    scopeOf: (url) => ({ privateHost: url.hostname, loopbackOnly: true })
  })
}
