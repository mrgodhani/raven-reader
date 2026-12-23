// What Raven knows about a picture in an article: the address it will load, every address it names,
// and whether two addresses are copies of one picture. Feeds and pages write the same address many
// ways (relative, protocol-relative, `&amp;`, a lazy-load attribute or a `srcset`), so a text search
// is not enough.

import { parseSrcset } from './srcset'

// Where a page keeps the address of a picture its script loads late.
const LAZY_ATTRS = ['data-src', 'data-lazy-src', 'data-original'] as const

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

/** No address of its own: an empty `src`, or a `data:` placeholder until a script runs. */
export function isPlaceholder(img: Element): boolean {
  const src = img.getAttribute('src')?.trim() ?? ''
  return !src || /^data:/i.test(src)
}

/** A declared size of 1 (`1`, `1px`): a tracking pixel, not a picture. */
export const isPixel = (el: Element): boolean =>
  ['width', 'height'].some((name) => /^\s*1(?:px)?\s*$/i.test(el.getAttribute(name) ?? ''))

/** The late addresses of a picture that has only a placeholder; none when it has its own `src`. */
export function lazySources(img: Element): string[] {
  if (!isPlaceholder(img)) return []
  return LAZY_ATTRS.map((name) => img.getAttribute(name) ?? '').filter(Boolean)
}

/** The addresses that load without a script. */
function loadedSources(img: Element): string[] {
  return [
    img.getAttribute('src') ?? '',
    ...parseSrcset(img.getAttribute('srcset') ?? '').map(({ url }) => url)
  ].filter(Boolean)
}

/** Every address an image gives for itself, the one it shows first. */
export function imageSources(img: Element): string[] {
  return [
    ...['src', ...LAZY_ATTRS].map((name) => img.getAttribute(name) ?? ''),
    ...parseSrcset(img.getAttribute('srcset') ?? '').map(({ url }) => url)
  ].filter(Boolean)
}

function holds(
  root: Element,
  address: string,
  base: string,
  sourcesOf: (img: Element) => string[]
): boolean {
  const target = imageIdentity(address, base)
  if (!target) return false
  const images = root.matches('img') ? [root] : [...root.querySelectorAll('img')]
  return images.some((img) =>
    sourcesOf(img).some((source) => imageIdentity(source, base) === target)
  )
}

/** Whether a page being read names a picture anywhere, a late address included. */
export const namesPicture = (root: Element, address: string, base = ''): boolean =>
  holds(root, address, base, imageSources)

/** Whether markup ready for the screen will really load a picture. */
export const loadsPicture = (root: Element, address: string, base = ''): boolean =>
  holds(root, address, base, loadedSources)

/**
 * A body whose late pictures load at once: Raven runs no page script, so each would stay blank. A
 * `<noscript>` copy of one goes: the sanitiser drops those, except at the very start of a body, where
 * the parser lifts the picture out and it would show twice. A tracking pixel stays unloaded. A body
 * with nothing to load is returned as written.
 */
export function loadLazyPictures(html: string, base = ''): string {
  if (!LAZY_ATTRS.some((name) => html.toLowerCase().includes(name))) return html
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  let changed = false
  for (const img of doc.body.querySelectorAll('img')) {
    const [address] = isPixel(img) ? [] : lazySources(img)
    if (!address) continue
    img.setAttribute('src', address)
    for (const name of LAZY_ATTRS) img.removeAttribute(name)
    for (const spare of doc.body.querySelectorAll('noscript img')) {
      if (spare !== img && namesPicture(spare, address, base)) spare.remove()
    }
    changed = true
  }
  return changed ? doc.body.innerHTML : html
}
