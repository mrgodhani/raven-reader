// @vitest-environment node
import { describe, expect, it } from 'vitest'
import en from './i18n/catalogs/en.json'
import {
  ERROR_CODES,
  decodeError,
  encodeError,
  errorMessage,
  isHttpStatus,
  type CodedError,
  type ErrorCode
} from './errors'

const plain = ERROR_CODES.filter((c): c is Exclude<ErrorCode, 'http'> => c !== 'http')

describe('ERROR_CODES', () => {
  it('is the closed list of errors that cross the bridge and the library', () => {
    expect([...ERROR_CODES]).toEqual([
      'timeout',
      'too-many-redirects',
      'private-network',
      'not-web-address',
      'no-feed-address',
      'http',
      'human-check',
      'not-a-feed',
      'network',
      'check-failed',
      'needs-desktop',
      'save-failed',
      'no-article',
      'not-a-page',
      'too-large',
      'ai-off',
      'ai-no-key',
      'ai-auth',
      'ai-quota',
      'ai-rate-limit',
      'ai-overloaded',
      'ai-too-long',
      'ai-refused',
      'ai-model-unavailable',
      'ai-empty',
      'ollama-unreachable',
      'ollama-not-found',
      'ollama-outdated',
      'ollama-cloud-model',
      'ollama-failed',
      'ollama-timeout',
      'keychain-unavailable',
      'sync-auth',
      'sync-rate-limit',
      'sync-server',
      'sync-bad-response',
      'sync-not-found',
      'sync-feed-refused',
      'sync-folder-name',
      'sync-folder-exists',
      'sync-folder-kept',
      'sync-folders-changed',
      'sync-not-applied',
      'proxy-unreachable',
      'proxy-auth',
      'proxy-config',
      'update-signature',
      'update-disk',
      'update-failed',
      'speech-unsupported',
      'no-text'
    ])
  })

  it('has no duplicates, and each code is lower-case words and hyphens', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length)
    for (const code of ERROR_CODES) expect(code).toMatch(/^[a-z]+(-[a-z]+)*$/)
  })

  it('has an English message for every code', () => {
    for (const code of ERROR_CODES) {
      expect(typeof (en.errors as Record<string, unknown>)[code], code).toBe('string')
    }
    expect(Object.keys(en.errors).sort()).toEqual([...ERROR_CODES].sort())
  })
})

describe('isHttpStatus', () => {
  it('takes whole numbers from 100 to 599 only', () => {
    for (const ok of [100, 200, 404, 500, 599]) expect(isHttpStatus(ok), String(ok)).toBe(true)
    for (const bad of [0, 99, 600, 404.5, -404, NaN, Infinity, '404', null, undefined, {}]) {
      expect(isHttpStatus(bad), String(bad)).toBe(false)
    }
  })
})

describe('encodeError', () => {
  it('writes a plain code as itself', () => {
    for (const code of plain) expect(encodeError({ code })).toBe(code)
  })

  it('writes an HTTP error with its status', () => {
    expect(encodeError({ code: 'http', status: 404 })).toBe('http:404')
    expect(encodeError({ code: 'http', status: 500 })).toBe('http:500')
  })
})

describe('decodeError', () => {
  it('reads back every code encodeError writes', () => {
    const all: CodedError[] = [
      ...plain.map((code) => ({ code })),
      { code: 'http', status: 100 },
      { code: 'http', status: 404 },
      { code: 'http', status: 599 }
    ]
    for (const error of all) expect(decodeError(encodeError(error))).toEqual(error)
  })

  it('gives a plain code no status', () => {
    expect(decodeError('timeout')).toEqual({ code: 'timeout' })
    expect(decodeError('timeout')).not.toHaveProperty('status')
  })

  it('treats anything that is not exactly a code as not a code', () => {
    const hostile = [
      '',
      ' ',
      'http',
      'http:',
      'http:4',
      'http:40',
      'http:99',
      'http:099',
      'http:0404',
      'http:600',
      'http:999',
      'http:99999',
      'http:abc',
      'http:4o4',
      'http: 404',
      'http:404 ',
      'http:404\n',
      'http:+404',
      'http:-404',
      'http:404.0',
      'http:4e2',
      'http:404:500',
      'HTTP:404',
      'Http:404',
      'timeout ',
      ' timeout',
      'timeout\n',
      'Timeout',
      'TIMEOUT',
      'timeout:404',
      'network:500',
      'time-out',
      'errors.timeout',
      '__proto__',
      'constructor',
      'prototype',
      'toString',
      'hasOwnProperty',
      'valueOf',
      'x'.repeat(100_000),
      'timeout'.repeat(10_000),
      `http:${'4'.repeat(10_000)}`
    ]
    for (const value of hostile) expect(decodeError(value), JSON.stringify(value)).toBeNull()
  })

  it('treats a sentence stored before codes existed as not a code', () => {
    for (const legacy of [
      'The site answered with HTTP 500.',
      'The site took too long to respond.',
      'Couldn’t reach packetandpixel.example: the server timed out after 30 seconds.',
      'getaddrinfo ENOTFOUND',
      'HTTP 500'
    ]) {
      expect(decodeError(legacy), legacy).toBeNull()
    }
  })

  it('treats a value that is not a string as not a code', () => {
    for (const value of [undefined, null, 404, {}, ['timeout'], { code: 'timeout' }]) {
      expect(decodeError(value as unknown as string)).toBeNull()
    }
  })
})

describe('errorMessage', () => {
  it('names the catalog message for a plain code, with no parameters', () => {
    for (const code of plain) expect(errorMessage({ code })).toEqual({ key: `errors.${code}` })
  })

  it('passes an HTTP status as text, so it is never formatted as a number', () => {
    expect(errorMessage({ code: 'http', status: 404 })).toEqual({
      key: 'errors.http',
      params: { status: '404' }
    })
  })
})
