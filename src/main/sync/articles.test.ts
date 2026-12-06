// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { localArticleId, localFeedId } from '../../shared/sync/ids'
import type { RemoteEntry } from '../../shared/sync/types'
import { entryArticle, entryRow, textFromHtml } from './articles'

const ACCOUNT = 'feedbin-k1'
const FEED = { siteUrl: 'https://site.example.test/' }
const STAMP = '2026-12-01T00:00:00.000Z'

const entry = (patch: Partial<RemoteEntry> = {}): RemoteEntry => ({
  remoteId: '42',
  remoteFeedId: '7',
  title: 'A title',
  url: 'https://site.example.test/a',
  contentHtml: '<p>Hello <b>world</b>.</p>',
  summary: 'Hello world.',
  author: 'Ada',
  publishedAt: '2026-11-30T10:00:00.000Z',
  ...patch
})

describe('textFromHtml', () => {
  it('drops tags, scripts and comments, decodes entities, and collapses whitespace', () => {
    expect(
      textFromHtml(
        '<p>Fish &amp; <b>c</b>hips&#39; &rsquo;n&hellip; &#x263A;&nbsp;&lt;3</p><script>x()</script><style>p{}</style><!-- c --><p>Two\n lines</p>',
        280
      )
    ).toBe("Fish & chips' ’n… ☺ <3 Two lines")
  })

  it('keeps words apart across block tags and together across inline ones', () => {
    expect(textFromHtml('<p>One</p><p>Two<br>Three</p><em>Fo</em>ur', 280)).toBe(
      'One Two Three Four'
    )
  })

  it('cuts long text on a word boundary with an ellipsis', () => {
    const out = textFromHtml(`<p>${'word '.repeat(100)}</p>`, 30)
    expect(out.endsWith('…')).toBe(true)
    expect(out.length).toBeLessThanOrEqual(31)
    expect(out).not.toMatch(/wor…$/)
  })

  it('ignores numeric entities that are not characters', () => {
    expect(textFromHtml('a&#xD800;b&#1114112;c', 280)).toBe('a&#xD800;b&#1114112;c')
  })
})

describe('entryArticle', () => {
  it('maps ids, fields and the Local rules', () => {
    const a = entryArticle(ACCOUNT, entry(), FEED, STAMP)
    expect(a).toEqual({
      id: localArticleId(ACCOUNT, '42'),
      feedId: localFeedId(ACCOUNT, '7'),
      title: 'A title',
      url: 'https://site.example.test/a',
      publishedAt: '2026-11-30T10:00:00.000Z',
      summary: 'Hello world.',
      contentHtml: '<p>Hello <b>world</b>.</p>',
      author: 'Ada'
    })
  })

  it('falls back to Untitled, the summary from the content, and the site for an unsafe link', () => {
    const a = entryArticle(
      ACCOUNT,
      entry({ title: null, summary: null, author: null, url: 'javascript:alert(1)' }),
      FEED,
      STAMP
    )
    expect(a.title).toBe('Untitled')
    expect(a.summary).toBe('Hello world.')
    expect(a.url).toBe(FEED.siteUrl)
    expect(a.author).toBeUndefined()
  })

  it('uses the summary, escaped, as the body when there is no content', () => {
    const a = entryArticle(ACCOUNT, entry({ contentHtml: null, summary: 'a < b & c' }), FEED, STAMP)
    expect(a.contentHtml).toBe('<p>a &lt; b &amp; c</p>')
    expect(
      entryArticle(ACCOUNT, entry({ contentHtml: null, summary: null }), FEED, STAMP)
    ).toMatchObject({ contentHtml: '', summary: '' })
  })

  it('strips markup from titles', () => {
    expect(
      entryArticle(ACCOUNT, entry({ title: '<b>Bold</b> &amp; plain' }), FEED, STAMP).title
    ).toBe('Bold & plain')
  })

  it('takes audio and video from the enclosure by the Local media rules', () => {
    const audio = entryArticle(
      ACCOUNT,
      entry({ enclosure: { url: 'https://cdn.example.test/e.mp3', type: '', durationSec: 61.4 } }),
      FEED,
      STAMP
    )
    expect(audio.media).toEqual({
      kind: 'audio',
      src: 'https://cdn.example.test/e.mp3',
      type: 'audio/mpeg',
      durationSec: 61
    })
    const video = entryArticle(
      ACCOUNT,
      entry({ enclosure: { url: 'https://cdn.example.test/e.mp4', type: 'video/mp4' } }),
      FEED,
      STAMP
    )
    expect(video.media).toEqual({
      kind: 'video',
      provider: 'file',
      src: 'https://cdn.example.test/e.mp4',
      type: 'video/mp4',
      durationSec: 0
    })
    for (const enclosure of [
      { url: 'https://cdn.example.test/i.png', type: 'image/png' },
      { url: 'ftp://cdn.example.test/e.mp3', type: 'audio/mpeg' },
      { url: 'https://cdn.example.test/e.mp3', type: 'audio/mpeg', durationSec: -5 }
    ]) {
      const a = entryArticle(ACCOUNT, entry({ enclosure }), FEED, STAMP)
      if (enclosure.durationSec === -5) expect(a.media).toMatchObject({ durationSec: 0 })
      else expect(a.media).toBeUndefined()
    }
  })

  it('stamps an entry without a date', () => {
    expect(entryArticle(ACCOUNT, entry({ publishedAt: '' }), FEED, STAMP).publishedAt).toBe(STAMP)
  })
})

describe('entryRow', () => {
  it('normalises the date, counts reading minutes and sets the flags', () => {
    const row = entryRow(
      ACCOUNT,
      entry({
        publishedAt: '2026-11-30T12:00:00+02:00',
        contentHtml: `<p>${'w '.repeat(500)}</p>`
      }),
      FEED,
      { read: true, favourite: true },
      STAMP
    )
    expect(row).toMatchObject({
      id: localArticleId(ACCOUNT, '42'),
      publishedAt: '2026-11-30T10:00:00.000Z',
      readingMinutes: 3,
      isRead: true,
      isFavourite: true,
      media: null,
      fullContentHtml: null
    })
    expect(entryRow(ACCOUNT, entry({ publishedAt: 'garbage' }), FEED, {}, STAMP).publishedAt).toBe(
      STAMP
    )
  })
})
