// Answers `app://raven/…` requests with the files of the built renderer, so the packaged app has an
// origin of its own instead of `file://` (see appUrl.ts). Nothing here imports Electron: the file
// reader is injected (in a packaged build `root` is inside app.asar), so it is tested in plain Node.
import { isAbsolute, join, relative, resolve, extname } from 'node:path'
import { APP_HOST, APP_SCHEME } from './appUrl'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav'
}

/** The file under `root` an `app://raven/…` request names, and its MIME type; null when refused. */
export function appFileFor(
  requestUrl: string,
  root: string
): { path: string; mime: string } | null {
  let url: URL
  try {
    url = new URL(requestUrl)
  } catch {
    return null
  }
  if (url.protocol !== `${APP_SCHEME}:`) return null
  if (url.hostname.toLowerCase() !== APP_HOST || url.port || url.username || url.password)
    return null

  let decoded: string
  try {
    decoded = decodeURIComponent(url.pathname)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null

  const name = decoded.replace(/^\/+/, '')
  // A drive letter would be a root of its own on Windows.
  if (/^[a-zA-Z]:/.test(name)) return null

  const path = resolve(root, name === '' ? 'index.html' : name)
  const inside = relative(resolve(root), path)
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) return null

  const mime = MIME[extname(path).toLowerCase()] ?? 'application/octet-stream'
  return { path: join(resolve(root), inside), mime }
}

export interface AppProtocolDeps {
  root: string
  readFile(path: string): Promise<Uint8Array>
  /** For an unexpected read failure (not a missing file); never given the file contents. */
  log?(message: string, error: unknown): void
}

const NOT_FOUND = new Set(['ENOENT', 'ENOTDIR'])

/** The function protocol.handle('app', …) is given: a Request in, a Response out. */
export function createAppProtocolHandler(
  deps: AppProtocolDeps
): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405 })
    }
    const file = appFileFor(request.url, deps.root)
    if (!file) return new Response(null, { status: 404 })

    let body: Uint8Array
    try {
      body = await deps.readFile(file.path)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      if (!code || !NOT_FOUND.has(code)) {
        deps.log?.(`app protocol: could not read ${relative(resolve(deps.root), file.path)}`, error)
      }
      return new Response(null, { status: 404 })
    }
    return new Response(request.method === 'HEAD' ? null : (body as BodyInit), {
      status: 200,
      headers: { 'Content-Type': file.mime, 'X-Content-Type-Options': 'nosniff' }
    })
  }
}
