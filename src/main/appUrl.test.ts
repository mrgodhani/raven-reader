// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { APP_HOST, APP_ORIGIN, APP_SCHEME, appPageUrl, originOf } from './appUrl'

describe('the app origin', () => {
  it('is app://raven', () => {
    expect(APP_SCHEME).toBe('app')
    expect(APP_HOST).toBe('raven')
    expect(APP_ORIGIN).toBe('app://raven')
  })

  it('addresses the bundled pages under it', () => {
    expect(appPageUrl('index.html')).toBe('app://raven/index.html')
    expect(appPageUrl('refresh-worker.html')).toBe('app://raven/refresh-worker.html')
  })
})

describe('originOf', () => {
  it('gives scheme and host for the app scheme, which URL calls an opaque origin', () => {
    expect(new URL('app://raven/index.html').origin).toBe('null')
    expect(originOf('app://raven/index.html')).toBe('app://raven')
    expect(originOf('app://raven')).toBe('app://raven')
  })

  it('gives the origin of a web address, port included', () => {
    expect(originOf('http://localhost:5173/index.html')).toBe('http://localhost:5173')
    expect(originOf('https://www.youtube-nocookie.com/embed/x?y=1')).toBe(
      'https://www.youtube-nocookie.com'
    )
  })

  it('is case-insensitive in scheme and host', () => {
    expect(originOf('APP://RAVEN/index.html')).toBe('app://raven')
  })

  it('is null for anything else', () => {
    for (const url of ['', 'not a url', 'file:///etc/passwd', 'about:blank', 'data:text/html,x']) {
      expect(originOf(url)).toBeNull()
    }
  })
})
