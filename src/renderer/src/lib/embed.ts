import type { EmbeddedVideo } from '@shared/types'

/**
 * The player address for an embedded video; the only place either provider's URL is written.
 * Every part taken from the article is encoded, so a stored id or hash can't change the host,
 * the path or the player's privacy settings (`dnt=1` for Vimeo, the nocookie host for YouTube).
 */
export function embedUrl(media: EmbeddedVideo): string {
  const id = encodeURIComponent(media.videoId)
  if (media.provider === 'vimeo') {
    const hash = media.hash ? `&h=${encodeURIComponent(media.hash)}` : ''
    return `https://player.vimeo.com/video/${id}?autoplay=1&dnt=1${hash}`
  }
  return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1`
}
