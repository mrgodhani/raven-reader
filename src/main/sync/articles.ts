// A service's entry as a stored article, by the same rules Local's feed checks use
// (SPEC-service-sync, behaviour 13): the title fallback and link rule (`articleFromItem`), the
// enclosure media rule (`mediaFrom`), reading minutes and date normalisation (`articleToRow`).
// The HTML is stored as received and sanitised at render, as feed HTML is.
import { articleFromItem } from '../../shared/articles'
import { mediaFrom } from '../../shared/media'
import { localArticleId, localFeedId } from '../../shared/sync/ids'
import type { RemoteEntry } from '../../shared/sync/types'
import { clipText } from '../../shared/text'
import type { Article, ArticleMedia, ParsedItem } from '../../shared/types'
import { articleToRow } from '../db/articles'

/** The same lengths Local's parser gives summaries and titles. */
const SUMMARY_LENGTH = 280
const TITLE_LENGTH = 400

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”'
}

/** Tags whose edges separate words; any other tag joins the text on either side. */
const BLOCK =
  /^(address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|td|th|tr|ul)$/i

function decodeEntity(match: string, body: string): string {
  if (body[0] !== '#') return NAMED[body.toLowerCase()] ?? match
  const code =
    body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : Number(body.slice(1))
  if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return match
  if (code >= 0xd800 && code <= 0xdfff) return match
  return String.fromCodePoint(code)
}

/**
 * Plain text from an HTML fragment without a DOM (the main process has none), for summaries and
 * titles: scripts, styles and comments go, block tags separate words, common entities are
 * decoded, and the result is collapsed and clipped like Local's.
 */
export function textFromHtml(html: string, max: number): string {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (_tag, name: string) =>
      BLOCK.test(name) ? ' ' : ''
    )
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, decodeEntity)
  return clipText(text, max)
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function enclosureMedia(enclosure: RemoteEntry['enclosure']): ArticleMedia | undefined {
  if (!enclosure) return undefined
  const d = enclosure.durationSec
  return mediaFrom([
    {
      url: enclosure.url,
      type: enclosure.type,
      medium: '',
      durationSec: d !== undefined && Number.isFinite(d) && d > 0 ? Math.round(d) : 0
    }
  ])
}

/** The entry in the shape Local's parser produces, so the shared article rules apply to it. */
function toItem(entry: RemoteEntry): ParsedItem {
  const media = enclosureMedia(entry.enclosure)
  const author = entry.author?.trim()
  return {
    guid: entry.remoteId,
    title: textFromHtml(entry.title ?? '', TITLE_LENGTH),
    url: entry.url,
    publishedAt: entry.publishedAt,
    summary: textFromHtml(entry.summary || entry.contentHtml || '', SUMMARY_LENGTH),
    contentHtml: entry.contentHtml ?? (entry.summary ? `<p>${escapeHtml(entry.summary)}</p>` : ''),
    ...(author ? { author } : {}),
    ...(media ? { media } : {})
  }
}

/** The article for an entry of the account. `stamp` dates an entry that carries no date. */
export function entryArticle(
  accountId: string,
  entry: RemoteEntry,
  feed: { siteUrl: string },
  stamp: string
): Article {
  return articleFromItem({
    id: localArticleId(accountId, entry.remoteId),
    feedId: localFeedId(accountId, entry.remoteFeedId),
    siteUrl: feed.siteUrl,
    item: toItem(entry),
    stamp
  })
}

/** The row to insert for an entry, with its starting read and favourite flags. */
export function entryRow(
  accountId: string,
  entry: RemoteEntry,
  feed: { siteUrl: string },
  flags: { read?: boolean; favourite?: boolean },
  stamp: string
): ReturnType<typeof articleToRow> {
  return articleToRow(entryArticle(accountId, entry, feed, stamp), flags, stamp)
}
