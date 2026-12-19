// A `srcset` is not a comma-separated list: an address may hold commas (a CDN's
// `.../f_auto,q_80/w_400/https://...`), and only a comma at the end of one ends it. Splitting on
// every comma cuts such an address in two and loads nothing. This follows the HTML parsing rule
// ("parse a srcset attribute"), kept small: an address is a run of non-space characters, and its
// descriptor runs to the next comma outside parentheses.

export type SrcsetCandidate = { url: string; descriptor: string }

export function parseSrcset(srcset: string): SrcsetCandidate[] {
  const out: SrcsetCandidate[] = []
  let i = 0
  const n = srcset.length
  while (i < n) {
    while (i < n && /[\s,]/.test(srcset[i])) i++
    if (i >= n) break
    let start = i
    while (i < n && !/\s/.test(srcset[i])) i++
    let url = srcset.slice(start, i)
    let descriptor = ''
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '')
    } else {
      while (i < n && /\s/.test(srcset[i])) i++
      start = i
      let depth = 0
      while (i < n && !(srcset[i] === ',' && depth === 0)) {
        if (srcset[i] === '(') depth++
        else if (srcset[i] === ')' && depth > 0) depth--
        i++
      }
      descriptor = srcset.slice(start, i).trim()
    }
    if (url) out.push({ url, descriptor })
  }
  return out
}

/** The `srcset` with every address passed through `fn`; descriptors are kept as they were. */
export function mapSrcsetUrls(srcset: string, fn: (url: string) => string): string {
  return parseSrcset(srcset)
    .map(({ url, descriptor }) => fn(url) + (descriptor ? ` ${descriptor}` : ''))
    .join(', ')
}

/** The address of the widest (`w`) or densest (`x`) candidate, else the first; '' when none. */
export function largestSrcsetUrl(srcset: string): string {
  let best = ''
  let bestSize = -1
  for (const { url, descriptor } of parseSrcset(srcset)) {
    const size = Number.parseFloat(descriptor) || 1
    if (size > bestSize) {
      best = url
      bestSize = size
    }
  }
  return best
}
