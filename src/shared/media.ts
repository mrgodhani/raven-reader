// Pure media rules shared by Local's feed parser (renderer) and the sync engine (main): which
// enclosure is playable audio or video, and a feed's kind from the media its items carry.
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
