// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { NO_UPDATE, updateError } from './errors'

const coded = (code: string, message = 'details from below'): Error =>
  Object.assign(new Error(message), { code })
const http = (statusCode: number): Error =>
  Object.assign(new Error(`HTTP error: ${statusCode}`), {
    name: 'HttpError',
    statusCode,
    code: `HTTP_ERROR_${statusCode}`
  })
const direct = { proxyBlocked: false }

describe('updateError', () => {
  it('treats “no release published yet” as no update, not a failure', () => {
    expect(updateError(coded('ERR_UPDATER_NO_PUBLISHED_VERSIONS'), direct)).toBe(NO_UPDATE)
    expect(updateError(coded('ERR_UPDATER_LATEST_VERSION_NOT_FOUND'), direct)).toBe(NO_UPDATE)
  })

  it('reports a download that failed its hash or signature check', () => {
    expect(updateError(coded('ERR_CHECKSUM_MISMATCH'), direct)).toEqual({
      code: 'update-signature'
    })
    expect(updateError(coded('ERR_UPDATER_INVALID_SIGNATURE'), direct)).toEqual({
      code: 'update-signature'
    })
    // Squirrel.Mac refuses an app signed by someone else with a message, not a code.
    expect(
      updateError(new Error('Code signature at URL file:///x did not pass validation'), direct)
    ).toEqual({ code: 'update-signature' })
  })

  it('reports a file system that would not take the update', () => {
    for (const code of ['ENOSPC', 'EACCES', 'EPERM', 'EROFS']) {
      expect(updateError(coded(code), direct)).toEqual({ code: 'update-disk' })
    }
  })

  it('passes an HTTP status through', () => {
    expect(updateError(http(503), direct)).toEqual({ code: 'http', status: 503 })
    expect(updateError(http(403), direct)).toEqual({ code: 'http', status: 403 })
  })

  it('reads Chromium network failures', () => {
    expect(updateError(new Error('net::ERR_INTERNET_DISCONNECTED'), direct)).toEqual({
      code: 'network'
    })
    expect(updateError(new Error('net::ERR_NAME_NOT_RESOLVED'), direct)).toEqual({
      code: 'network'
    })
    expect(updateError(new Error('net::ERR_CONNECTION_TIMED_OUT'), direct)).toEqual({
      code: 'timeout'
    })
    expect(updateError(new Error('net::ERR_TIMED_OUT'), direct)).toEqual({ code: 'timeout' })
  })

  it('names the proxy when the proxy is what failed', () => {
    for (const net of [
      'net::ERR_PROXY_CONNECTION_FAILED',
      'net::ERR_TUNNEL_CONNECTION_FAILED',
      'net::ERR_SOCKS_CONNECTION_FAILED'
    ]) {
      expect(updateError(new Error(net), direct)).toEqual({ code: 'proxy-unreachable' })
    }
    expect(updateError(http(407), direct)).toEqual({ code: 'proxy-auth' })
    expect(updateError(new Error('net::ERR_PROXY_AUTH_UNSUPPORTED'), direct)).toEqual({
      code: 'proxy-auth'
    })
  })

  it('blames the proxy settings when they could not be used at all', () => {
    expect(
      updateError(new Error('net::ERR_PROXY_CONNECTION_FAILED'), { proxyBlocked: true })
    ).toEqual({ code: 'proxy-config' })
  })

  it('falls back to a general failure for anything else', () => {
    expect(updateError(coded('ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'), direct)).toEqual({
      code: 'update-failed'
    })
    expect(updateError(new Error('something odd'), direct)).toEqual({ code: 'update-failed' })
    expect(updateError('a string', direct)).toEqual({ code: 'update-failed' })
    expect(updateError(undefined, direct)).toEqual({ code: 'update-failed' })
  })

  it('never carries the original message', () => {
    const result = updateError(coded('ERR_CHECKSUM_MISMATCH', 'secret path /Users/x'), direct)
    expect(JSON.stringify(result)).not.toContain('secret')
  })
})
