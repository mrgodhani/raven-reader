// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { appFileFor, createAppProtocolHandler } from './appProtocol'

let base: string
let root: string

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'raven-app-'))
  root = join(base, 'renderer')
  mkdirSync(join(root, 'assets'), { recursive: true })
  mkdirSync(join(base, 'renderer-evil'))
  writeFileSync(join(root, 'index.html'), '<html>index</html>')
  writeFileSync(join(root, 'assets', 'x.js'), 'export {}')
  writeFileSync(join(base, 'package.json'), '{}')
  writeFileSync(join(base, 'renderer-evil', 'secret.txt'), 'secret')
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const at = (path: string): string | undefined => appFileFor(`app://raven${path}`, root)?.path
const rel = (path: string): string => join(root, path)

describe('appFileFor', () => {
  it('serves index.html for the root and by name', () => {
    expect(at('/')).toBe(rel('index.html'))
    expect(at('')).toBe(rel('index.html'))
    expect(at('/index.html')).toBe(rel('index.html'))
    expect(at('/refresh-worker.html')).toBe(rel('refresh-worker.html'))
  })

  it('ignores the query and the fragment', () => {
    expect(at('/assets/x.js?v=1#top')).toBe(rel('assets/x.js'))
    expect(at('/?a=b')).toBe(rel('index.html'))
  })

  it('accepts a mixed-case host and percent-encoded names', () => {
    expect(appFileFor('app://RAVEN/assets/x.js', root)?.path).toBe(rel('assets/x.js'))
    expect(at('/assets/%78.js')).toBe(rel('assets/x.js'))
  })

  it.each([
    ['index.html', 'text/html; charset=utf-8'],
    ['a.js', 'text/javascript; charset=utf-8'],
    ['a.mjs', 'text/javascript; charset=utf-8'],
    ['a.css', 'text/css; charset=utf-8'],
    ['a.json', 'application/json'],
    ['a.map', 'application/json'],
    ['a.svg', 'image/svg+xml'],
    ['a.png', 'image/png'],
    ['a.jpg', 'image/jpeg'],
    ['a.JPEG', 'image/jpeg'],
    ['a.gif', 'image/gif'],
    ['a.webp', 'image/webp'],
    ['a.ico', 'image/x-icon'],
    ['a.woff2', 'font/woff2'],
    ['a.woff', 'font/woff'],
    ['a.ttf', 'font/ttf'],
    ['a.wasm', 'application/wasm'],
    ['a.txt', 'text/plain; charset=utf-8'],
    ['a.wav', 'audio/wav'],
    ['a.bin', 'application/octet-stream'],
    ['noext', 'application/octet-stream']
  ])('types %s as %s', (name, mime) => {
    expect(appFileFor(`app://raven/assets/${name}`, root)?.mime).toBe(mime)
  })

  it.each([
    '/assets/..%2f..%2fpackage.json',
    '/..%5c..%5cpackage.json',
    '/assets\\..\\..\\package.json',
    '/%00.html',
    '/index.html%00.png',
    '/C:/Windows/win.ini',
    '/%43%3a/Windows/win.ini',
    '/%'
  ])('refuses %s', (path) => {
    expect(at(path)).toBeUndefined()
  })

  it('keeps a double slash inside the root', () => {
    const found = at('//etc/passwd')
    expect(found === undefined || found.startsWith(root + sep)).toBe(true)
  })

  // The URL parser drops dot segments that climb above the root before we see them, so these
  // name a file inside the root (which then does not exist) and never the one outside it.
  it.each([
    '/../package.json',
    '/%2e%2e/package.json',
    '/%2E%2E/package.json',
    '/assets/../../package.json',
    '/../renderer-evil/secret.txt',
    '/%2e%2e/renderer-evil/secret.txt'
  ])('keeps %s inside the root', (path) => {
    const found = at(path)
    expect(found === undefined || found.startsWith(root + sep)).toBe(true)
    expect(found).not.toBe(join(base, 'package.json'))
    expect(found).not.toBe(join(base, 'renderer-evil', 'secret.txt'))
  })

  it.each([
    'app://evil/index.html',
    'app://raven.evil/index.html',
    'app://raven:8080/index.html',
    'app://user@raven/index.html',
    'app://user:pw@raven/index.html',
    'https://raven/index.html',
    'file:///etc/passwd',
    'not a url',
    ''
  ])('refuses the address %s', (url) => {
    expect(appFileFor(url, root)).toBeNull()
  })
})

describe('createAppProtocolHandler', () => {
  const handler = (extra: Partial<Parameters<typeof createAppProtocolHandler>[0]> = {}) =>
    createAppProtocolHandler({ root, readFile, ...extra })
  const get = (url: string, method = 'GET') =>
    new Request(url, { method: method === 'GET' || method === 'HEAD' ? method : method })

  it('answers a page with its type and nosniff', async () => {
    const res = await handler()(get('app://raven/'))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(await res.text()).toBe('<html>index</html>')
  })

  it('answers a nested asset with a query string', async () => {
    const res = await handler()(get('app://raven/assets/x.js?v=2'))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/javascript; charset=utf-8')
    expect(await res.text()).toBe('export {}')
  })

  it('adds no CORS or CSP headers', async () => {
    const res = await handler()(get('app://raven/'))
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(res.headers.get('Content-Security-Policy')).toBeNull()
  })

  it('answers HEAD with the headers and no body', async () => {
    const res = await handler()(get('app://raven/', 'HEAD'))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    expect(await res.text()).toBe('')
  })

  it.each(['POST', 'PUT', 'DELETE', 'PATCH'])('refuses %s with 405', async (method) => {
    const res = await handler()(new Request('app://raven/', { method }))
    expect(res.status).toBe(405)
    expect(await res.text()).toBe('')
  })

  it('answers a refused address with an empty 404', async () => {
    const log = vi.fn()
    for (const url of ['app://raven/../package.json', 'app://evil/index.html']) {
      const res = await handler({ log })(get(url))
      expect(res.status).toBe(404)
      expect(await res.text()).toBe('')
    }
    expect(log).not.toHaveBeenCalled()
  })

  it('answers a missing file with 404 and does not log', async () => {
    const log = vi.fn()
    const res = await handler({ log })(get('app://raven/assets/none.js'))
    expect(res.status).toBe(404)
    expect(log).not.toHaveBeenCalled()
  })

  it('treats ENOTDIR as missing', async () => {
    const log = vi.fn()
    const readFile = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { code: 'ENOTDIR' }))
    const res = await handler({ log, readFile })(get('app://raven/index.html/y'))
    expect(res.status).toBe(404)
    expect(log).not.toHaveBeenCalled()
  })

  it('logs once on another read error, without contents or the request URL', async () => {
    const log = vi.fn()
    const failure = Object.assign(new Error('boom'), { code: 'EACCES' })
    const readFile = vi.fn().mockRejectedValue(failure)
    const res = await handler({ log, readFile })(get('app://raven/assets/x.js?token=abc'))
    expect(res.status).toBe(404)
    expect(await res.text()).toBe('')
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0][1]).toBe(failure)
    expect(String(log.mock.calls[0][0])).not.toContain('token=abc')
  })

  it('does not throw when no logger is given', async () => {
    const readFile = vi.fn().mockRejectedValue(new Error('boom'))
    const res = await handler({ readFile })(get('app://raven/'))
    expect(res.status).toBe(404)
  })
})
