// Whether an article body already shows its cover image. Feeds usually take the thumbnail from the
// body's own first image, but the body may write the same address another way (relative,
// protocol-relative, `&amp;`, a lazy-load attribute or a `srcset`), so a text search is not enough.

import { parseSrcset } from './srcset'

const SOURCE_ATTRS = ['src', 'data-src', 'data-lazy-src', 'data-original'] as const

// Copies of one upload: WordPress adds `-150x150` or `-scaled` before the extension, and image
// optimisers add their own extension after it (`photo-300x200.jpg.webp`).
const COPY_FORMAT = /(\.(?:jpe?g|png|gif))\.(?:webp|avif)$/i
const COPY_SIZE = /-(?:\d{2,4}x\d{2,4}|scaled)(?=\.[a-z]+$)/i

// A path segment that only says how to serve the picture: `1200x800`, `16:9`, `w_400,c_limit`,
// `width=400,q=80`, Blogger's `s1600` and `w400-h300`, and Cloudflare's `cdn-cgi/image`.
const TRANSFORM =
  /^(?:\d{2,4}x\d{2,4}|\d{1,2}:\d{1,2}|(?:w|h|c|q|f|g|ar|dpr|fl)_[^/,]+(?:,[a-z]{1,3}_[^/,]+)*|(?:width|height|w|h|q|quality|fit|format|f|dpr)=[^/]+|s\d{2,4}(?:-[a-z]+)?|w\d{2,4}-h\d{2,4}(?:-[a-z]+)*)$/i

const IMAGE_FILE = /\.(?:jpe?g|png|gif|webp|avif|svg|bmp)$/i
/** Parameters that say which picture it is, where the path doesn't name an image file. */
const NAMES_PICTURE =
  /^(?:id|img|image|file|filename|src|path|name|photo|p|media|asset|key|fid|uuid|attachment(?:_?id)?)$/i

// The picture an image proxy or CDN was asked for, when its own address holds another.
function proxied(url: URL): string | null {
  const named = url.searchParams.get('url')
  if (named && (/^https?:\/\//i.test(named) || IMAGE_FILE.test(named))) return named
  const inPath = /\/(https?(?::|%3A)(?:\/|%2F){1,2}.+)$/i.exec(url.pathname)?.[1]
  if (!inPath) return null
  try {
    return decodeURIComponent(inPath).replace(/^(https?:)\/+/i, '$1//')
  } catch {
    return null
  }
}

/**
 * An address reduced to what names the picture: host and path, without scheme, fragment, the marks
 * of a resized or converted copy, or a query that only asks for one. Empty when it isn't a web
 * address.
 */
export function imageIdentity(value: string, base: string): string {
  const href = value.trim()
  if (!href || /^data:/i.test(href)) return ''
  try {
    let url = new URL(href, base || undefined)
    const inner = proxied(url)
    if (inner) url = new URL(inner, url)
    if (!/^https?:$/.test(url.protocol)) return ''
    const segments = url.pathname.replace(/^\/cdn-cgi\/image(?=\/)/i, '').split('/')
    const file = segments.pop() ?? ''
    const path = [...segments.filter((s) => !TRANSFORM.test(s.replace(/%2C/gi, ','))), file]
      .join('/')
      .replace(COPY_FORMAT, '$1')
      .replace(COPY_SIZE, '')
    if (IMAGE_FILE.test(path)) return url.host + path
    const named = [...url.searchParams].filter(([name]) => NAMES_PICTURE.test(name))
    return `${url.host}${path}${named.map(([name, v]) => `?${name}=${v}`).join('')}`
  } catch {
    return ''
  }
}

/** Every address an image gives for itself, the one it shows first. */
export function imageSources(img: Element): string[] {
  return [
    ...SOURCE_ATTRS.map((name) => img.getAttribute(name) ?? ''),
    ...parseSrcset(img.getAttribute('srcset') ?? '').map(({ url }) => url)
  ].filter(Boolean)
}

export function bodyShowsImage(html: string, cover: string, base = ''): boolean {
  if (!/<img[\s/>]/i.test(html)) return false
  const target = imageIdentity(cover, base)
  if (!target) return false
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  return [...doc.body.querySelectorAll('img')].some((img) =>
    imageSources(img).some((source) => imageIdentity(source, base) === target)
  )
}
