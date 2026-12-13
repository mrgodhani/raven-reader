// Pure media rules shared by Local's feed parser (renderer) and the sync engine (main): which
// enclosure is playable audio or video, which item is a Vimeo video, and a feed's kind from the
// media its items carry.
import type { ArticleMedia, MediaKind } from './types'

const AUDIO_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac'
}
const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg'
}

export interface MediaCandidate {
  url: string
  type: string
  medium: string
  durationSec: number
}

function extensionOf(url: string): string {
  try {
    return /\.([a-z0-9]+)$/i.exec(new URL(url).pathname)?.[1].toLowerCase() ?? ''
  } catch {
    return ''
  }
}

/**
 * The first usable audio or video among the candidates, in priority order. The kind comes
 * from the MIME type, then media:content's medium, then the file extension, so an enclosure
 * with no type or a wrong one still works. Only http(s) addresses are kept.
 */
export function mediaFrom(candidates: MediaCandidate[]): ArticleMedia | undefined {
  for (const c of candidates) {
    if (!/^https?:\/\//i.test(c.url)) continue
    const type = c.type.toLowerCase().split(';')[0].trim()
    if (type.startsWith('image/')) continue
    const ext = extensionOf(c.url)
    let kind: 'audio' | 'video' | undefined
    if (type.startsWith('audio/') || c.medium === 'audio') kind = 'audio'
    else if (type.startsWith('video/') || c.medium === 'video') kind = 'video'
    else if (ext in AUDIO_TYPES) kind = 'audio'
    else if (ext in VIDEO_TYPES) kind = 'video'
    if (!kind) continue
    const known = type.startsWith('audio/') || type.startsWith('video/')
    const mime = known ? type : ((kind === 'audio' ? AUDIO_TYPES : VIDEO_TYPES)[ext] ?? `${kind}/*`)
    return kind === 'audio'
      ? { kind, src: c.url, type: mime, durationSec: c.durationSec }
      : { kind, provider: 'file', src: c.url, type: mime, durationSec: c.durationSec }
  }
  return undefined
}

type VimeoMedia = Extract<ArticleMedia, { provider: 'vimeo' }>

/** Vimeo video ids are digits only; the hash of an unlisted video is lowercase hex. */
export const VIMEO_ID = /^\d{1,15}$/
export const VIMEO_HASH = /^[0-9a-f]{6,32}$/

function httpUrl(raw: string | undefined): URL | undefined {
  if (!raw) return undefined
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return undefined
  }
  return url.protocol === 'https:' || url.protocol === 'http:' ? url : undefined
}

/** The path's segments, with empty ones (a trailing slash) left out. */
function segmentsOf(url: URL): string[] {
  return url.pathname.split('/').filter(Boolean)
}

/** `https://player.vimeo.com/video/<id>[?h=<hash>]`; a malformed hash is dropped, not the video. */
function fromPlayerUrl(raw: string | undefined): { videoId: string; hash?: string } | undefined {
  const url = httpUrl(raw)
  if (!url || url.hostname !== 'player.vimeo.com') return undefined
  const [first, id, ...rest] = segmentsOf(url)
  if (first !== 'video' || rest.length || !id || !VIMEO_ID.test(id)) return undefined
  const hash = url.searchParams.get('h') ?? ''
  return VIMEO_HASH.test(hash) ? { videoId: id, hash } : { videoId: id }
}

/**
 * A video page on vimeo.com: `/<id>`, `/<id>/<hash>`, `/channels/<name>/<id>` or
 * `/groups/<name>/videos/<id>`. Anything else (a user page, a channel, a bad hash) is not a video.
 */
function fromLink(raw: string | undefined): { videoId: string; hash?: string } | undefined {
  const url = httpUrl(raw)
  if (!url || (url.hostname !== 'vimeo.com' && url.hostname !== 'www.vimeo.com')) return undefined
  const s = segmentsOf(url)
  let id: string | undefined
  let hash: string | undefined
  if (s.length === 1 || s.length === 2) [id, hash] = s
  else if (s.length === 3 && s[0] === 'channels') id = s[2]
  else if (s.length === 4 && s[0] === 'groups' && s[2] === 'videos') id = s[3]
  if (!id || !VIMEO_ID.test(id)) return undefined
  if (hash === undefined) return { videoId: id }
  return VIMEO_HASH.test(hash) ? { videoId: id, hash } : undefined
}

/**
 * The Vimeo video an item carries: from its `media:player` URL first, else from its link.
 * Only player.vimeo.com, vimeo.com and www.vimeo.com over http(s) count, and the id and hash must
 * match `VIMEO_ID` and `VIMEO_HASH`, so the player URL Raven builds never takes anything else
 * from the feed. A negative or non-finite duration becomes 0 ("unknown").
 */
export function vimeoFrom(input: {
  playerUrl?: string
  link?: string
  durationSec: number
}): VimeoMedia | undefined {
  const found = fromPlayerUrl(input.playerUrl) ?? fromLink(input.link)
  if (!found) return undefined
  const durationSec =
    Number.isFinite(input.durationSec) && input.durationSec > 0 ? input.durationSec : 0
  return { kind: 'video', provider: 'vimeo', ...found, durationSec }
}

/** Podcast or video when most of the items that carry media do; a tie goes to podcast only for iTunes feeds. */
export function feedKind(
  items: ReadonlyArray<{ media?: ArticleMedia }>,
  itunes: boolean
): MediaKind {
  const audio = items.filter((i) => i.media?.kind === 'audio').length
  const video = items.filter((i) => i.media?.kind === 'video').length
  if (!audio && !video) return 'article'
  if (audio !== video) return audio > video ? 'podcast' : 'video'
  return itunes ? 'podcast' : 'video'
}
