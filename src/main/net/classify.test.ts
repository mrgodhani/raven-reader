// @vitest-environment node
import { errors } from 'undici'
import { describe, expect, it } from 'vitest'
import { ProxyConfigError } from '../proxy/errors'
import { RAVEN_PRIVATE } from './address'
import { BodyTooLarge } from './body'
import { classifyFailure, type FailureContext } from './classify'

const DIRECT: FailureContext = { callerAborted: false, deadlineFired: false, proxied: false }
const PROXIED: FailureContext = { ...DIRECT, proxied: true }

const coded = (code: string, message = code): NodeJS.ErrnoException =>
  Object.assign(new Error(message), { code })

/** What undici `fetch` throws for a connection failure: a TypeError with the cause inside. */
const fetchFailed = (cause: unknown): TypeError => new TypeError('fetch failed', { cause })

/** An error whose cause chain puts `inner` at `depth`, counting the thrown error itself as 1. */
function atDepth(inner: Error, depth: number): Error {
  let error = inner
  for (let level = depth; level > 1; level--) {
    error = new Error(`wrapper ${level}`, { cause: error })
  }
  return error
}

const tunnel407 = (): Error =>
  new errors.RequestAbortedError('Proxy response (407) !== 200 when HTTP Tunneling')
const timeoutDom = (): DOMException => new DOMException('The operation timed out', 'TimeoutError')

describe('classifyFailure: the fixed order, one step at a time', () => {
  it('1. a caller abort wins over everything', () => {
    const ctx = { callerAborted: true, deadlineFired: true, proxied: true }
    expect(classifyFailure(new ProxyConfigError(), ctx)).toBe('caller-abort')
    expect(classifyFailure(new BodyTooLarge(), ctx)).toBe('caller-abort')
  })

  it('2. the net module’s own BodyTooLarge is too-large', () => {
    expect(classifyFailure(new BodyTooLarge(), { ...PROXIED, deadlineFired: true })).toBe(
      'too-large'
    )
  })

  it('3. a ProxyConfigError is proxy-config, even after the deadline', () => {
    expect(classifyFailure(new ProxyConfigError(), { ...PROXIED, deadlineFired: true })).toBe(
      'proxy-config'
    )
    expect(classifyFailure(new ProxyConfigError(), DIRECT)).toBe('proxy-config')
  })

  it('4. the lease’s deadline firing is timeout, whatever the error', () => {
    expect(classifyFailure(coded('ECONNREFUSED'), { ...DIRECT, deadlineFired: true })).toBe(
      'timeout'
    )
    expect(classifyFailure(new Error('anything'), { ...DIRECT, deadlineFired: true })).toBe(
      'timeout'
    )
  })

  it('5. a proxied failure the proxy rules recognise is that proxy code', () => {
    expect(classifyFailure(coded('ECONNRESET'), PROXIED)).toBe('proxy-unreachable')
    expect(classifyFailure(coded('UND_ERR_SOCKS5_AUTH_REJECTED'), PROXIED)).toBe('proxy-auth')
  })

  it.each([
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_BODY_TIMEOUT',
    'UND_ERR_CONNECT_TIMEOUT',
    'ETIMEDOUT'
  ])('6. a %s anywhere in the cause chain is timeout', (code) => {
    expect(classifyFailure(coded(code), DIRECT)).toBe('timeout')
    expect(classifyFailure(atDepth(coded(code), 5), DIRECT)).toBe('timeout')
  })

  it.each(['TimeoutError', 'AbortError'])('6. an uncoded error named %s is timeout', (name) => {
    // fetchText's fetchImpl seam rejects like this, with no timer behind it.
    const seam = Object.assign(new Error('The operation was aborted'), { name })
    expect(classifyFailure(seam, DIRECT)).toBe('timeout')
    expect(classifyFailure(new DOMException('stopped', name), DIRECT)).toBe('timeout')
    expect(classifyFailure(fetchFailed(seam), DIRECT)).toBe('timeout')
  })

  it('7. RAVEN_PRIVATE in the cause chain is private-network', () => {
    expect(classifyFailure(fetchFailed(coded(RAVEN_PRIVATE)), DIRECT)).toBe('private-network')
  })

  it('8. anything else is network', () => {
    for (const thrown of [new Error(''), coded('ENOTFOUND'), 'a string', undefined, null, 42]) {
      expect(classifyFailure(thrown, DIRECT)).toBe('network')
    }
  })
})

describe('classifyFailure: interactions', () => {
  it('a proxied ETIMEDOUT before the deadline is proxy-unreachable', () => {
    expect(classifyFailure(coded('ETIMEDOUT'), PROXIED)).toBe('proxy-unreachable')
  })

  it('a proxied failure after the deadline fired is timeout', () => {
    expect(classifyFailure(coded('ETIMEDOUT'), { ...PROXIED, deadlineFired: true })).toBe('timeout')
    expect(classifyFailure(tunnel407(), { ...PROXIED, deadlineFired: true })).toBe('timeout')
  })

  it('a proxied failure after the caller stopped is caller-abort, never a proxy code', () => {
    const ctx = { ...PROXIED, callerAborted: true }
    expect(classifyFailure(coded('ECONNREFUSED'), ctx)).toBe('caller-abort')
    expect(classifyFailure(tunnel407(), ctx)).toBe('caller-abort')
  })

  it('finds RAVEN_PRIVATE at depth 1 and depth 5, not at depth 6', () => {
    expect(classifyFailure(coded(RAVEN_PRIVATE), DIRECT)).toBe('private-network')
    expect(classifyFailure(atDepth(coded(RAVEN_PRIVATE), 5), DIRECT)).toBe('private-network')
    expect(classifyFailure(atDepth(coded(RAVEN_PRIVATE), 6), DIRECT)).toBe('network')
  })

  it('finds a timeout cause at depth 5, not at depth 6', () => {
    expect(classifyFailure(atDepth(coded('ETIMEDOUT'), 6), DIRECT)).toBe('network')
  })

  it('a direct undici connect timeout is timeout, bare or wrapped by fetch (BC2)', () => {
    const connect = new errors.ConnectTimeoutError('Connect Timeout Error')
    expect(classifyFailure(connect, DIRECT)).toBe('timeout')
    expect(classifyFailure(fetchFailed(connect), DIRECT)).toBe('timeout')
  })

  it('a proxied undici connect timeout stays proxy-unreachable', () => {
    const connect = new errors.ConnectTimeoutError('Connect Timeout Error')
    expect(classifyFailure(fetchFailed(connect), PROXIED)).toBe('proxy-unreachable')
  })

  it('ECONNREFUSED is network direct and proxy-unreachable proxied', () => {
    expect(classifyFailure(coded('ECONNREFUSED'), DIRECT)).toBe('network')
    expect(classifyFailure(coded('ECONNREFUSED'), PROXIED)).toBe('proxy-unreachable')
  })

  it('a 407 tunnel failure is proxy-auth proxied and network direct', () => {
    expect(classifyFailure(tunnel407(), PROXIED)).toBe('proxy-auth')
    expect(classifyFailure(fetchFailed(tunnel407()), PROXIED)).toBe('proxy-auth')
    // undici names it AbortError, but it carries its own code, so it is not read as a timeout.
    expect(classifyFailure(tunnel407(), DIRECT)).toBe('network')
  })

  it('a proxied, uncoded TimeoutError with no deadline is timeout, not a crash', () => {
    // A DOMException's code is a number; the proxy rules expect strings.
    expect(classifyFailure(timeoutDom(), PROXIED)).toBe('timeout')
  })

  it('returns only the code string, never text from below', () => {
    const secret = 'https://user:hunter2@feeds.example.test/?token=abc'
    const inputs: [unknown, FailureContext][] = [
      [coded('ECONNREFUSED', secret), DIRECT],
      [coded('ECONNREFUSED', secret), PROXIED],
      [coded(RAVEN_PRIVATE, secret), DIRECT],
      [new Error(secret), { ...DIRECT, deadlineFired: true }],
      [new Error(secret), { ...DIRECT, callerAborted: true }]
    ]
    const allowed = [
      'caller-abort',
      'too-large',
      'proxy-config',
      'timeout',
      'proxy-unreachable',
      'proxy-auth',
      'private-network',
      'network'
    ]
    for (const [error, ctx] of inputs) {
      const code = classifyFailure(error, ctx)
      expect(typeof code).toBe('string')
      expect(allowed).toContain(code)
      expect(code).not.toContain('hunter2')
    }
  })
})

// Each client's current catch block, replayed as an error and a context, gives the code it gives
// today. The one order reproduces all three once each client's own errors are taken out (they
// check those themselves). Rows marked BC2 / BC3 are the approved behaviour changes.
describe('classifyFailure reproduces each client’s current order', () => {
  const dnsRefused = fetchFailed(coded(RAVEN_PRIVATE, 'Refused a local-network address'))
  const rows: [string, unknown, FailureContext, string][] = [
    // fetchText (fetch.ts catch): private → proxy-config → timeout name → proxy code → network.
    ['fetchText: guard refusal in the cause', dnsRefused, DIRECT, 'private-network'],
    ['fetchText: proxy settings unusable', new ProxyConfigError(), DIRECT, 'proxy-config'],
    [
      'fetchText: the deadline fired (a TimeoutError)',
      timeoutDom(),
      { ...PROXIED, deadlineFired: true },
      'timeout'
    ],
    [
      'fetchText: the fetchImpl seam rejects with a TimeoutError',
      Object.assign(new Error('aborted'), { name: 'TimeoutError' }),
      DIRECT,
      'timeout'
    ],
    [
      'fetchText: the fetchImpl seam rejects with an AbortError',
      Object.assign(new Error('aborted'), { name: 'AbortError' }),
      DIRECT,
      'timeout'
    ],
    [
      'fetchText: proxied refusal',
      fetchFailed(coded('ECONNREFUSED')),
      PROXIED,
      'proxy-unreachable'
    ],
    ['fetchText: proxied 407', fetchFailed(tunnel407()), PROXIED, 'proxy-auth'],
    ['fetchText: direct DNS failure', fetchFailed(coded('ENOTFOUND')), DIRECT, 'network'],
    ['fetchText: a bare TypeError', new TypeError('fetch failed'), DIRECT, 'network'],
    ['fetchText: a thrown string', 'a string', DIRECT, 'network'],
    [
      'fetchText: direct connect timeout (BC2: was network)',
      fetchFailed(new errors.ConnectTimeoutError()),
      DIRECT,
      'timeout'
    ],

    // sync (transport.ts exchange catch): caller → own → proxy-config → timer → proxy code →
    // timeout causes → private → network.
    [
      'sync: caller aborted',
      coded('ECONNREFUSED'),
      { ...PROXIED, callerAborted: true },
      'caller-abort'
    ],
    ['sync: proxy settings unusable', new ProxyConfigError(), PROXIED, 'proxy-config'],
    [
      'sync: own timer fired on a proxied route',
      coded('ECONNRESET'),
      { ...PROXIED, deadlineFired: true },
      'timeout'
    ],
    ['sync: proxied ETIMEDOUT', coded('ETIMEDOUT'), PROXIED, 'proxy-unreachable'],
    [
      'sync: proxied SOCKS5 login refused',
      coded('UND_ERR_SOCKS5_AUTH_REJECTED'),
      PROXIED,
      'proxy-auth'
    ],
    ['sync: direct connect timeout', new errors.ConnectTimeoutError(), DIRECT, 'timeout'],
    ['sync: direct headers timeout', new errors.HeadersTimeoutError(), DIRECT, 'timeout'],
    ['sync: direct body timeout', new errors.BodyTimeoutError(), DIRECT, 'timeout'],
    ['sync: guard refusal', atDepth(coded(RAVEN_PRIVATE), 2), DIRECT, 'private-network'],
    ['sync: direct refusal', coded('ECONNREFUSED'), DIRECT, 'network'],
    ['sync: an aborted request with no timer', new errors.RequestAbortedError(), DIRECT, 'network'],
    ['sync: body over the cap', new BodyTooLarge(), DIRECT, 'too-large'],

    // AI (defaultSend + createGuard): caller → proxy-config → proxy code unless the guard fired →
    // own timer → network.
    [
      'AI: caller stopped on a proxied route',
      coded('ECONNREFUSED'),
      { ...PROXIED, callerAborted: true },
      'caller-abort'
    ],
    ['AI: proxy settings unusable', new ProxyConfigError(), PROXIED, 'proxy-config'],
    ['AI: proxied refusal', coded('ECONNREFUSED'), PROXIED, 'proxy-unreachable'],
    // AI passes its guard signal as `caller`, so a guard timer firing reads as caller-abort here
    // and the guard decides it is a timeout; AI never sets deadlineFired.
    [
      'AI: proxied failure after its guard fired',
      coded('ECONNRESET'),
      { ...PROXIED, callerAborted: true },
      'caller-abort'
    ],
    [
      'AI: direct failure after its guard fired',
      new errors.RequestAbortedError(),
      { ...DIRECT, callerAborted: true },
      'caller-abort'
    ],
    ['AI: direct reset', coded('ECONNRESET'), DIRECT, 'network'],
    ['AI: stream over the cap', new BodyTooLarge(), DIRECT, 'too-large'],
    [
      'AI: direct connect timeout (BC2: was network)',
      new errors.ConnectTimeoutError(),
      DIRECT,
      'timeout'
    ],
    [
      'AI: guard refusal (BC3: was network)',
      atDepth(coded(RAVEN_PRIVATE), 2),
      DIRECT,
      'private-network'
    ]
  ]

  it.each(rows)('%s', (_name, error, ctx, expected) => {
    expect(classifyFailure(error, ctx)).toBe(expected)
  })
})
