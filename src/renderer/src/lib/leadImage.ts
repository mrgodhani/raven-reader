// Whether an article body already shows its cover image. Feeds usually take the thumbnail from the
// body's own first image, but the body may write the same address another way (relative,
// protocol-relative, `&amp;`, a lazy-load attribute or a `srcset`), so a text search is not enough.

const SOURCE_ATTRS = ['src', 'data-src', 'data-lazy-src', 'data-original'] as const

/** An address reduced to what names the picture: host and path, without scheme, query or fragment. */
function identity(value: string, base: string): string {
  const href = value.trim()
  if (!href || /^data:/i.test(href)) return ''
  try {
    const url = new URL(href, base || undefined)
    return /^https?:$/.test(url.protocol) ? `${url.host}${url.pathname}` : ''
  } catch {
    return ''
  }
}

export function bodyShowsImage(html: string, cover: string, base = ''): boolean {
  if (!/<img[\s/>]/i.test(html)) return false
  const target = identity(cover, base)
  if (!target) return false
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  for (const img of doc.body.querySelectorAll('img')) {
    const candidates = [
      ...SOURCE_ATTRS.map((name) => img.getAttribute(name) ?? ''),
      ...(img.getAttribute('srcset') ?? '')
        .split(',')
        .map((entry) => entry.trim().split(/\s+/)[0] ?? '')
    ]
    if (candidates.some((c) => identity(c, base) === target)) return true
  }
  return false
}
