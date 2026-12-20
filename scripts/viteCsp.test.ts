// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEV_CONNECT_SOURCES, devCsp, withDevConnectSources } from '../vite.csp'

const read = (file: string): string => readFileSync(resolve(__dirname, '..', file), 'utf8')

const policyOf = (html: string): string =>
  html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/)?.[1] ?? ''

const directive = (html: string, name: string): string[] | undefined =>
  policyOf(html)
    .split(';')
    .map((part) => part.trim().split(/\s+/))
    .find(([key]) => key === name)
    ?.slice(1)

describe('the reader page’s CSP as shipped', () => {
  const html = read('src/renderer/index.html')

  // The renderer reaches the network only through main; a packaged build has no dev server.
  it('connects to its own origin and nothing else', () => {
    expect(directive(html, 'connect-src')).toEqual(["'self'"])
  })

  it('names no development address anywhere', () => {
    expect(policyOf(html)).not.toMatch(/localhost|ws:/)
  })
})

describe('withDevConnectSources', () => {
  it('lets the dev server’s hot reload connect, during development only', () => {
    const html = withDevConnectSources(read('src/renderer/index.html'))
    expect(directive(html, 'connect-src')).toEqual(["'self'", ...DEV_CONNECT_SOURCES])
  })

  it('changes nothing else in the policy', () => {
    const before = read('src/renderer/index.html')
    const after = withDevConnectSources(before)
    const without = (html: string): string[] =>
      policyOf(html)
        .split(';')
        .map((part) => part.trim())
        .filter((part) => !part.startsWith('connect-src'))
    expect(without(after)).toEqual(without(before))
  })

  // The refresh worker connects nowhere, in development too.
  it('leaves a page that connects nowhere alone', () => {
    const worker = read('src/renderer/refresh-worker.html')
    expect(withDevConnectSources(worker)).toBe(worker)
  })
})

describe('devCsp', () => {
  it('runs only under the dev server, never in a build', () => {
    expect(devCsp().apply).toBe('serve')
  })
})
