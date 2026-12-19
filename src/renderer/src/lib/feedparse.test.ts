import { describe, expect, it } from 'vitest'
import { parseFeed } from './feedparse'
import {
  ATOM,
  JSONFEED,
  PODCAST,
  RSS,
  vimeoChannelRss,
  vimeoUserRss,
  YOUTUBE
} from './__fixtures__/feeds'

describe('parseFeed', () => {
  it('reads an RSS 2.0 feed and its items', () => {
    const feed = parseFeed(RSS)!
    expect(feed).toMatchObject({
      format: 'rss',
      title: 'Example News',
      siteUrl: 'https://news.example/',
      kind: 'article'
    })
    expect(feed.items).toHaveLength(2)
    expect(feed.items[0]).toMatchObject({
      guid: 'n-1',
      title: 'First story',
      url: 'https://news.example/1',
      author: 'Ana Ruiz',
      summary: 'Short summary here.',
      publishedAt: '2026-11-28T09:00:00.000Z',
      thumbnail: 'https://news.example/a.jpg'
    })
    expect(feed.items[0].contentHtml).toContain('Full body text')
    expect(feed.items[1].thumbnail).toBe('https://news.example/b.jpg')
    expect(feed.items[1].guid).toBe('https://news.example/2')
  })

  it('recognises podcasts and their audio', () => {
    const feed = parseFeed(PODCAST)!
    expect(feed.kind).toBe('podcast')
    expect(feed.items[0].media).toEqual({
      kind: 'audio',
      src: 'https://pod.example/ep9.mp3',
      type: 'audio/mpeg',
      durationSec: 2892
    })
    expect(feed.items[0].thumbnail).toBe('https://pod.example/cover.jpg')
  })

  it('reads an Atom feed', () => {
    const feed = parseFeed(ATOM)!
    expect(feed).toMatchObject({
      format: 'atom',
      title: 'Atom Blog',
      siteUrl: 'https://blog.example/'
    })
    expect(feed.items[0]).toMatchObject({
      guid: 'tag:blog.example,2026:1',
      url: 'https://blog.example/hello',
      author: 'Kim Lee',
      summary: 'The summary',
      publishedAt: '2026-11-27T10:00:00.000Z'
    })
    expect(feed.items[0].contentHtml).toContain('Atom body')
  })

  it('turns a YouTube channel feed into playable videos', () => {
    const feed = parseFeed(YOUTUBE)!
    expect(feed.kind).toBe('video')
    expect(feed.items[0].media).toEqual({
      kind: 'video',
      provider: 'youtube',
      videoId: 'aqz-KE-bpKQ',
      durationSec: 0
    })
    expect(feed.items[0].thumbnail).toBe('https://i1.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg')
    expect(feed.items[0].summary).toBe('An open movie.')
  })

  it('reads a JSON Feed', () => {
    const feed = parseFeed(JSONFEED)!
    expect(feed).toMatchObject({
      format: 'json',
      title: 'JSON Site',
      siteUrl: 'https://json.example/'
    })
    expect(feed.items[0]).toMatchObject({
      guid: 'j-1',
      title: 'From JSON',
      thumbnail: 'https://json.example/i.jpg',
      author: 'Jo'
    })
  })

  it('returns null for web pages and garbage', () => {
    expect(parseFeed('<!doctype html><html><head><title>Hi</title></head></html>')).toBeNull()
    expect(parseFeed('not xml at all')).toBeNull()
    expect(parseFeed('{"hello":1}')).toBeNull()
  })
})

const rss = (items: string, channel = '', ns = ''): string =>
  `<?xml version="1.0"?><rss version="2.0" ${ns}><channel><title>T</title><link>https://s.example/</link>${channel}${items}</channel></rss>`
const atom = (entries: string, ns = ''): string =>
  `<feed xmlns="http://www.w3.org/2005/Atom" ${ns}><title>T</title><link href="https://s.example/"/>${entries}</feed>`
const MEDIA_NS = 'xmlns:media="http://search.yahoo.com/mrss/"'
const ITUNES_NS = 'xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"'

describe('parseFeed: formats', () => {
  it('reads RSS 0.91 without namespaces', () => {
    const feed = parseFeed(
      `<rss version="0.91"><channel><title>Old</title><link>https://old.example/</link>
        <item><title>One</title><link>https://old.example/1</link><description>Hi</description></item>
      </channel></rss>`
    )!
    expect(feed).toMatchObject({ format: 'rss', title: 'Old', kind: 'article' })
    expect(feed.items[0]).toMatchObject({
      title: 'One',
      url: 'https://old.example/1',
      summary: 'Hi'
    })
  })

  it('reads RSS 1.0 (RDF), where items sit beside the channel', () => {
    const feed = parseFeed(
      `<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
        xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <channel rdf:about="https://r.example/"><title>RDF</title><link>https://r.example/</link></channel>
        <item rdf:about="https://r.example/1"><title>Uno</title><link>https://r.example/1</link>
          <dc:date>2026-01-02T03:04:05Z</dc:date><dc:creator>Eve</dc:creator></item>
      </rdf:RDF>`
    )!
    expect(feed).toMatchObject({ format: 'rss', title: 'RDF', siteUrl: 'https://r.example/' })
    expect(feed.items[0]).toMatchObject({
      guid: 'https://r.example/1',
      author: 'Eve',
      publishedAt: '2026-01-02T03:04:05.000Z'
    })
  })

  it('reads Atom 0.3 with its issued and modified dates', () => {
    const feed = parseFeed(
      `<feed version="0.3" xmlns="http://purl.org/atom/ns#"><title>Old Atom</title>
        <link rel="alternate" type="text/html" href="https://a.example/"/>
        <entry><title>E</title><link rel="alternate" href="https://a.example/e"/><id>tag:a,1</id>
          <issued>2026-02-03T04:05:06Z</issued><modified>2026-02-04T04:05:06Z</modified>
          <content type="text/html" mode="escaped">&lt;p&gt;Body&lt;/p&gt;</content></entry>
      </feed>`
    )!
    expect(feed).toMatchObject({ format: 'atom', title: 'Old Atom', siteUrl: 'https://a.example/' })
    expect(feed.items[0]).toMatchObject({
      guid: 'tag:a,1',
      publishedAt: '2026-02-03T04:05:06.000Z',
      contentHtml: '<p>Body</p>'
    })
  })

  it('reads JSON Feed 1.1 authors and falls back to external_url', () => {
    const feed = parseFeed(
      JSON.stringify({
        version: 'https://jsonfeed.org/version/1.1',
        title: 'J',
        home_page_url: 'https://j.example/',
        items: [
          { id: '1', external_url: 'https://elsewhere.example/p', title: 'Link', content_text: 'x' }
        ]
      })
    )!
    expect(feed.items[0]).toMatchObject({ url: 'https://elsewhere.example/p', title: 'Link' })
  })

  it('copes with a byte-order mark, a missing XML declaration and leading whitespace', () => {
    const body =
      '<rss version="2.0"><channel><title>X</title><item><title>a</title></item></channel></rss>'
    expect(parseFeed(`${String.fromCharCode(0xfeff)}  \n${body}`)?.title).toBe('X')
  })

  it('repairs bare ampersands and HTML entities that XML does not define', () => {
    const feed = parseFeed(
      `<?xml version="1.0"?><rss version="2.0"><channel><title>Tom & Jerry&nbsp;Show &copy; 2026</title>
        <item><title>R&D &mdash; a &amp; b</title><link>https://x.example/?a=1&b=2</link></item>
      </channel></rss>`
    )!
    expect(feed.title).toBe('Tom & Jerry Show © 2026')
    expect(feed.items[0].title).toBe('R&D — a & b')
    expect(feed.items[0].url).toBe('https://x.example/?a=1&b=2')
  })

  it('still rejects documents that are not feeds', () => {
    expect(parseFeed('<html><body><p>hi &amp; bye</p></body></html>')).toBeNull()
    expect(parseFeed('<rss')).toBeNull()
    expect(parseFeed('{"version":"1","items":[]}')).toBeNull()
  })

  it('resolves relative links against the feed address and xml:base', () => {
    const feed = parseFeed(
      rss(
        `<item><title>a</title><link>/posts/1</link><enclosure url="/a.mp3" type="audio/mpeg"/></item>`
      ),
      'https://s.example/feeds/main.xml'
    )!
    expect(feed.items[0].url).toBe('https://s.example/posts/1')
    expect(feed.items[0].media).toMatchObject({ src: 'https://s.example/a.mp3' })

    const based = parseFeed(
      `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://b.example/blog/"><title>B</title>
        <entry xml:base="2026/"><title>E</title><link href="post"/><id>1</id></entry></feed>`
    )!
    expect(based.items[0].url).toBe('https://b.example/blog/2026/post')
  })
})

describe('parseFeed: media', () => {
  it('reads an RSS video enclosure as direct video and the feed as video', () => {
    const feed = parseFeed(
      rss(
        `<item><title>v</title><enclosure url="https://v.example/a.mp4" type="video/mp4" length="9"/>
          <itunes:duration>1:02:03</itunes:duration></item>`,
        '',
        ITUNES_NS
      )
    )!
    expect(feed.items[0].media).toEqual({
      kind: 'video',
      provider: 'file',
      src: 'https://v.example/a.mp4',
      type: 'video/mp4',
      durationSec: 3723
    })
    expect(feed.kind).toBe('video')
  })

  it('decides the kind from the file extension when an enclosure has no useful type', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><enclosure url="https://p.example/a.mp3?token=1"/></item>
         <item><title>2</title><enclosure url="https://p.example/b.m4v" type="application/octet-stream"/></item>
         <item><title>3</title><enclosure url="https://p.example/readme.pdf" type="application/pdf"/></item>`
      )
    )!
    expect(feed.items[0].media).toMatchObject({
      kind: 'audio',
      src: 'https://p.example/a.mp3?token=1'
    })
    expect(feed.items[1].media).toMatchObject({ kind: 'video', provider: 'file' })
    expect(feed.items[2].media).toBeUndefined()
  })

  it('reads media:content for audio and video, inside or outside media:group', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><media:content url="https://m.example/a.mp3" type="audio/mpeg" duration="75"/></item>
         <item><title>2</title><media:group><media:content url="https://m.example/b" medium="video" type="video/webm" duration="30"/></media:group></item>
         <item><title>3</title><media:content url="https://m.example/c.jpg" medium="image"/></item>`,
        '',
        MEDIA_NS
      )
    )!
    expect(feed.items[0].media).toMatchObject({ kind: 'audio', durationSec: 75 })
    expect(feed.items[1].media).toMatchObject({
      kind: 'video',
      provider: 'file',
      type: 'video/webm',
      durationSec: 30
    })
    expect(feed.items[2].media).toBeUndefined()
    expect(feed.items[2].thumbnail).toBe('https://m.example/c.jpg')
  })

  it('prefers the enclosure over media:content', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><media:content url="https://m.example/other.mp4" type="video/mp4"/>
          <enclosure url="https://m.example/main.mp3" type="audio/mpeg"/></item>`,
        '',
        MEDIA_NS
      )
    )!
    expect(feed.items[0].media).toMatchObject({ kind: 'audio', src: 'https://m.example/main.mp3' })
  })

  it('reads Atom enclosure links, with the kind from type or extension', () => {
    const feed = parseFeed(
      atom(
        `<entry><title>a</title><id>1</id><link href="https://a.example/1"/>
           <link rel="enclosure" href="https://a.example/1.mp3" type="audio/mpeg" length="5"/></entry>
         <entry><title>b</title><id>2</id><link href="https://a.example/2"/>
           <link rel="enclosure" href="https://a.example/2.mp4"/></entry>`
      )
    )!
    expect(feed.items[0].media).toMatchObject({ kind: 'audio', src: 'https://a.example/1.mp3' })
    expect(feed.items[1].media).toMatchObject({ kind: 'video', provider: 'file' })
    expect(feed.items[0].url).toBe('https://a.example/1')
  })

  it('reads JSON Feed attachments for audio and video', () => {
    const feed = parseFeed(
      JSON.stringify({
        version: 'https://jsonfeed.org/version/1.1',
        title: 'J',
        items: [
          {
            id: '1',
            attachments: [
              { url: 'https://j.example/a.m4a', mime_type: 'audio/mp4', duration_in_seconds: 61 }
            ]
          },
          {
            id: '2',
            attachments: [
              { url: 'https://j.example/b.mp4', mime_type: 'video/mp4', duration_in_seconds: 5 }
            ]
          }
        ]
      })
    )!
    expect(feed.items[0].media).toMatchObject({ kind: 'audio', durationSec: 61 })
    expect(feed.items[1].media).toMatchObject({ kind: 'video', provider: 'file', durationSec: 5 })
  })

  it('turns a duration that is not a number into 0 rather than NaN', () => {
    const feed = parseFeed(
      JSON.stringify({
        version: 'https://jsonfeed.org/version/1.1',
        title: 'J',
        items: [
          {
            id: '1',
            attachments: [
              {
                url: 'https://j.example/a.mp3',
                mime_type: 'audio/mpeg',
                duration_in_seconds: 'n/a'
              }
            ]
          }
        ]
      })
    )!
    expect(feed.items[0].media).toMatchObject({ kind: 'audio', durationSec: 0 })
  })

  it('keeps image enclosures as thumbnails, never as media', () => {
    const feed = parseFeed(
      rss(
        `<item><title>i</title><enclosure url="https://i.example/p.png" type="image/png"/></item>`
      )
    )!
    expect(feed.items[0].media).toBeUndefined()
    expect(feed.items[0].thumbnail).toBe('https://i.example/p.png')
  })

  it('drops media whose address is not http or https', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><enclosure url="javascript:alert(1)" type="audio/mpeg"/></item>
         <item><title>2</title><enclosure url="file:///etc/a.mp3" type="audio/mpeg"/></item>
         <item><title>3</title><enclosure url="data:audio/mpeg;base64,AAAA" type="audio/mpeg"/></item>`
      )
    )!
    for (const item of feed.items) expect(item.media).toBeUndefined()
    expect(feed.kind).toBe('article')
  })

  it('reads durations in seconds, MM:SS and HH:MM:SS', () => {
    const dur = (d: string): number | undefined => {
      const f = parseFeed(
        rss(
          `<item><title>a</title><enclosure url="https://d.example/a.mp3" type="audio/mpeg"/><itunes:duration>${d}</itunes:duration></item>`,
          '',
          ITUNES_NS
        )
      )!
      return f.items[0].media?.durationSec
    }
    expect(dur('90')).toBe(90)
    expect(dur('1:30')).toBe(90)
    expect(dur('1:01:30')).toBe(3690)
    expect(dur('nonsense')).toBe(0)
  })

  it('sets the feed kind from the media its items carry', () => {
    const mixed = parseFeed(
      rss(
        `<item><title>1</title><enclosure url="https://k.example/1.mp4" type="video/mp4"/></item>
         <item><title>2</title><enclosure url="https://k.example/2.mp4" type="video/mp4"/></item>
         <item><title>3</title><enclosure url="https://k.example/3.mp3" type="audio/mpeg"/></item>
         <item><title>4</title></item>`
      )
    )!
    expect(mixed.kind).toBe('video')
    const tie = (ns: string): string =>
      rss(
        `<item><title>1</title><enclosure url="https://k.example/1.mp4" type="video/mp4"/></item>
         <item><title>2</title><enclosure url="https://k.example/2.mp3" type="audio/mpeg"/></item>`,
        ns ? '<itunes:author>A</itunes:author>' : '',
        ns
      )
    expect(parseFeed(tie(ITUNES_NS))!.kind).toBe('podcast')
    expect(parseFeed(tie(''))!.kind).toBe('video')
  })
})

describe('parseFeed: Vimeo', () => {
  it('turns a Vimeo channel feed into a video feed named with its channel title', () => {
    const feed = parseFeed(vimeoChannelRss)!
    expect(feed).toMatchObject({
      format: 'rss',
      title: 'Vimeo / Vimeo Staff Picks',
      kind: 'video'
    })
    expect(feed.items).toHaveLength(2)
    expect(feed.items[0]).toMatchObject({
      guid: 'tag:vimeo,2026-12-12:clip1252153244',
      title: 'River Light',
      url: 'https://vimeo.com/channels/staffpicks/1252153244',
      thumbnail: 'https://i.vimeocdn.com/video/1001-river-d_960?region=us'
    })
    expect(feed.items[0].media).toEqual({
      kind: 'video',
      provider: 'vimeo',
      videoId: '1252153244',
      hash: '7982cbb2f6',
      durationSec: 959
    })
    expect(feed.items[1].media).toEqual({
      kind: 'video',
      provider: 'vimeo',
      videoId: '1251990001',
      hash: '0a1b2c3d4e',
      durationSec: 312
    })
    expect(feed.items[1].thumbnail).toBe('https://i.vimeocdn.com/video/1002-birds-d_960?region=us')
  })

  it('turns a Vimeo user feed, whose items link the bare video page, into a video feed', () => {
    const feed = parseFeed(vimeoUserRss)!
    expect(feed).toMatchObject({ title: 'Vimeo / The New York Times’s videos', kind: 'video' })
    expect(feed.items.map((i) => i.media)).toEqual([
      {
        kind: 'video',
        provider: 'vimeo',
        videoId: '1251800528',
        hash: 'ebcf5e196a',
        durationSec: 184
      },
      {
        kind: 'video',
        provider: 'vimeo',
        videoId: '1251700042',
        hash: '5f6e7d8c9b',
        durationSec: 95
      }
    ])
    expect(feed.items[0]).toMatchObject({
      url: 'https://vimeo.com/1251800528',
      thumbnail: 'https://i.vimeocdn.com/video/2001-market-d_960?region=us'
    })
    expect(feed.items[1].thumbnail).toBe('https://i.vimeocdn.com/video/2002-ferry-d_960?region=us')
  })

  it('reads media:player inside media:group, directly or in its media:content', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><link>https://example.com/1</link>
           <media:group><media:content medium="video" duration="40"><media:player url="https://player.vimeo.com/video/111"/></media:content></media:group></item>
         <item><title>2</title><link>https://example.com/2</link>
           <media:group><media:player url="https://player.vimeo.com/video/222?h=abcdef12"/></media:group></item>`,
        '',
        MEDIA_NS
      )
    )!
    expect(feed.items[0].media).toEqual({
      kind: 'video',
      provider: 'vimeo',
      videoId: '111',
      durationSec: 40
    })
    expect(feed.items[1].media).toEqual({
      kind: 'video',
      provider: 'vimeo',
      videoId: '222',
      hash: 'abcdef12',
      durationSec: 0
    })
    expect(feed.kind).toBe('video')
  })

  it('recognises a Vimeo item from its link when it carries media:content but no player', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><link>https://vimeo.com/groups/shorts/videos/333</link>
           <media:content medium="video" duration="70"/></item>
         <item><title>2</title><link>https://vimeo.com/334</link>
           <media:group><media:content medium="video" duration="80"/></media:group></item>`,
        '',
        MEDIA_NS
      )
    )!
    expect(feed.items.map((i) => i.media)).toEqual([
      { kind: 'video', provider: 'vimeo', videoId: '333', durationSec: 70 },
      { kind: 'video', provider: 'vimeo', videoId: '334', durationSec: 80 }
    ])
    expect(feed.kind).toBe('video')
  })

  it('recognises a bare Vimeo link in a feed that comes from vimeo.com', () => {
    const feed = parseFeed(
      `<?xml version="1.0"?><rss version="2.0"><channel><title>Vimeo / Shorts</title>
         <link>https://vimeo.com/groups/shorts/videos</link>
         <item><title>1</title><link>https://vimeo.com/groups/shorts/videos/335</link></item>
       </channel></rss>`
    )!
    expect(feed.items[0].media).toEqual({
      kind: 'video',
      provider: 'vimeo',
      videoId: '335',
      durationSec: 0
    })
    expect(feed.kind).toBe('video')
  })

  it('keeps a link aggregator with one vimeo.com item an article feed', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><link>https://example.com/a</link><description>x</description></item>
         <item><title>2</title><link>https://vimeo.com/123456</link><description>y</description></item>
         <item><title>3</title><link>https://example.com/b</link><description>z</description></item>`,
        '<image><url>https://s.example/logo.png</url></image>'
      )
    )!
    for (const item of feed.items) {
      expect(item.media).toBeUndefined()
      expect(item.thumbnail).toBeUndefined()
    }
    expect(feed.kind).toBe('article')
  })

  it('keeps an Atom link aggregator with one vimeo.com entry an article feed', () => {
    const feed = parseFeed(
      atom(
        `<entry><title>a</title><id>1</id><link href="https://example.com/a"/></entry>
         <entry><title>b</title><id>2</id><link href="https://vimeo.com/123456"/></entry>`
      )
    )!
    for (const item of feed.items) expect(item.media).toBeUndefined()
    expect(feed.kind).toBe('article')
  })

  it('takes the first Vimeo player, past a media:content with another player', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><link>https://vimeo.com/999</link>
           <media:content medium="video" duration="10"><media:player url="https://www.youtube.com/watch?v=abc"/></media:content>
           <media:content medium="video" duration="20"><media:player url="https://player.vimeo.com/video/123?h=abcdef12"/></media:content></item>`,
        '',
        MEDIA_NS
      )
    )!
    expect(feed.items[0].media).toEqual({
      kind: 'video',
      provider: 'vimeo',
      videoId: '123',
      hash: 'abcdef12',
      durationSec: 20
    })
  })

  it('keeps a real video file over a Vimeo player or link', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><link>https://vimeo.com/444</link>
           <enclosure url="https://v.example/a.mp4" type="video/mp4"/></item>
         <item><title>2</title><link>https://vimeo.com/555</link>
           <media:content url="https://v.example/b.webm" type="video/webm" duration="12"><media:player url="https://player.vimeo.com/video/555"/></media:content></item>`,
        '',
        MEDIA_NS
      )
    )!
    expect(feed.items[0].media).toMatchObject({
      kind: 'video',
      provider: 'file',
      src: 'https://v.example/a.mp4'
    })
    expect(feed.items[1].media).toMatchObject({
      kind: 'video',
      provider: 'file',
      src: 'https://v.example/b.webm',
      durationSec: 12
    })
  })

  it('leaves an article feed whose bodies link Vimeo pages as articles', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><link>https://blog.example/1</link>
           <description>&lt;p&gt;Watch &lt;a href="https://vimeo.com/1252153244"&gt;this&lt;/a&gt;.&lt;/p&gt;</description></item>
         <item><title>2</title><link>https://blog.example/2</link>
           <description>See https://player.vimeo.com/video/1252153244</description></item>`
      )
    )!
    for (const item of feed.items) expect(item.media).toBeUndefined()
    expect(feed.kind).toBe('article')
  })

  it('ignores a player on a lookalike host and a link that is not a video page', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><link>https://vimeo.com/channels/staffpicks</link>
           <media:content medium="video"><media:player url="https://player.vimeo.com.evil.example/video/1"/></media:content></item>
         <item><title>2</title><link>https://notvimeo.com/123</link></item>`,
        '',
        MEDIA_NS
      )
    )!
    for (const item of feed.items) expect(item.media).toBeUndefined()
    expect(feed.kind).toBe('article')
  })

  it('reads Vimeo media in Atom after yt:videoId and enclosure files', () => {
    const feed = parseFeed(
      atom(
        `<entry><title>a</title><id>1</id><link href="https://vimeo.com/777"/>
           <media:group><media:content medium="video" duration="61"><media:player url="https://player.vimeo.com/video/777?h=deadbeef"/><media:thumbnail url="https://i.vimeocdn.com/777.jpg"/></media:content></media:group></entry>
         <entry><title>b</title><id>2</id><link href="https://vimeo.com/888"/><media:content medium="video" duration="33"/></entry>
         <entry><title>c</title><id>3</id><link href="https://vimeo.com/999"/>
           <link rel="enclosure" href="https://a.example/c.mp4" type="video/mp4"/></entry>
         <entry><title>d</title><id>4</id><yt:videoId>abc123</yt:videoId><link href="https://vimeo.com/1000"/></entry>`,
        `${MEDIA_NS} xmlns:yt="http://www.youtube.com/xml/schemas/2015"`
      )
    )!
    expect(feed.items[0].media).toEqual({
      kind: 'video',
      provider: 'vimeo',
      videoId: '777',
      hash: 'deadbeef',
      durationSec: 61
    })
    expect(feed.items[0].thumbnail).toBe('https://i.vimeocdn.com/777.jpg')
    expect(feed.items[1].media).toEqual({
      kind: 'video',
      provider: 'vimeo',
      videoId: '888',
      durationSec: 33
    })
    expect(feed.items[2].media).toMatchObject({ provider: 'file', src: 'https://a.example/c.mp4' })
    expect(feed.items[3].media).toMatchObject({ provider: 'youtube', videoId: 'abc123' })
    expect(feed.kind).toBe('video')
  })
})

describe('parseFeed: nested media:thumbnail', () => {
  it('uses a thumbnail inside media:content or media:group > media:content', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><media:content medium="video"><media:thumbnail url="https://t.example/1.jpg"/></media:content></item>
         <item><title>2</title><media:group><media:content medium="video"><media:thumbnail url="/2.jpg"/></media:content></media:group></item>`,
        '',
        MEDIA_NS
      ),
      'https://t.example/feed.xml'
    )!
    expect(feed.items[0].thumbnail).toBe('https://t.example/1.jpg')
    expect(feed.items[1].thumbnail).toBe('https://t.example/2.jpg')
  })

  it('comes after the existing sources and after an image in the body', () => {
    const nested = `<media:content medium="video"><media:thumbnail url="https://t.example/nested.jpg"/></media:content>`
    const feed = parseFeed(
      rss(
        `<item><title>1</title><media:thumbnail url="https://t.example/direct.jpg"/>${nested}</item>
         <item><title>2</title><enclosure url="https://t.example/enc.png" type="image/png"/>${nested}</item>
         <item><title>3</title><description>&lt;img src="https://t.example/body.jpg"&gt;</description>${nested}</item>
         <item><title>4</title>${nested}<media:content medium="image" url="https://t.example/medium.jpg"/></item>
         <item><title>5</title>${nested}<media:content type="image/webp" url="https://t.example/typed.webp"/></item>
         <item><title>6</title>${nested}<itunes:image href="https://t.example/itunes.jpg"/></item>`,
        '<image><url>https://t.example/channel.jpg</url></image>',
        `${MEDIA_NS} ${ITUNES_NS}`
      )
    )!
    expect(feed.items.map((i) => i.thumbnail)).toEqual([
      'https://t.example/direct.jpg',
      'https://t.example/enc.png',
      'https://t.example/body.jpg',
      'https://t.example/medium.jpg',
      'https://t.example/typed.webp',
      'https://t.example/itunes.jpg'
    ])
  })

  it('does not replace the body image an article feed already shows', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><description>&lt;img src="https://cdn.example/x.jpg"&gt;</description>
           <media:content url="https://cdn.example/x.jpg"><media:thumbnail url="https://cdn.example/x-thumb.jpg"/></media:content></item>`,
        '',
        MEDIA_NS
      )
    )!
    expect(feed.items[0].thumbnail).toBe('https://cdn.example/x.jpg')
  })

  it('does the same in Atom, and still fills a gap or beats the channel image', () => {
    const nested = `<media:content url="https://cdn.example/x.jpg"><media:thumbnail url="https://cdn.example/x-thumb.jpg"/></media:content>`
    const atomFeed = parseFeed(
      atom(
        `<entry><title>a</title><id>1</id><content type="html">&lt;img src="https://cdn.example/x.jpg"&gt;</content>${nested}</entry>
         <entry><title>b</title><id>2</id>${nested}</entry>`,
        MEDIA_NS
      )
    )!
    expect(atomFeed.items[0].thumbnail).toBe('https://cdn.example/x.jpg')
    expect(atomFeed.items[1].thumbnail).toBe('https://cdn.example/x-thumb.jpg')
    const rssFeed = parseFeed(
      rss(
        `<item><title>1</title><link>https://vimeo.com/123</link><media:content medium="video"><media:thumbnail url="https://cdn.example/n.jpg"/></media:content></item>`,
        '<image><url>https://cdn.example/channel.jpg</url></image>',
        MEDIA_NS
      )
    )!
    expect(rssFeed.items[0].thumbnail).toBe('https://cdn.example/n.jpg')
  })
})

describe('parseFeed: undeclared namespace prefixes', () => {
  // Shaped like blogTO's feed: RSS 2.0 that declares atom, dc and xlink but uses media: anyway.
  const CITY_GUIDE = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xlink="http://www.w3.org/1999/xlink"><channel>
<title>City Guide</title><link>https://city.example</link><description></description>
<atom:link href="https://city.example/rss/articles.xml" rel="self"></atom:link>
<item><title>A bakery opens on Queen Street</title><link>https://city.example/2026/12/bakery/</link>
<description>&lt;img src="https://cdn.city.example/body-a.jpg?w=1200&amp;amp;h=630"&gt;&lt;p&gt;Fresh bread &amp;amp; pastries.&lt;/p&gt;</description>
<guid>https://city.example/2026/12/bakery/</guid><pubDate>Sat, 12 Dec 2026 15:00:00 -0500</pubDate><dc:creator>Sam Lee</dc:creator>
<media:content medium="image" type="image/jpeg" url="https://cdn.city.example/a.jpg?w=1200&amp;h=630" width="1200"><media:title>Bakery front</media:title></media:content></item>
<item><title>Where to skate this winter</title><link>https://city.example/2026/12/skating/</link>
<description>&lt;p&gt;Rinks across the city.&lt;/p&gt;</description>
<guid>https://city.example/2026/12/skating/</guid><pubDate>Fri, 11 Dec 2026 09:30:00 -0500</pubDate>
<media:content medium="image" type="image/jpeg" url="https://cdn.city.example/b.jpg" width="1200"><media:title>Rink</media:title></media:content></item>
</channel></rss>`

  it('reads a feed shaped like blogTO’s, with an image on each item', () => {
    const feed = parseFeed(CITY_GUIDE, 'https://city.example/rss/articles.xml')!
    expect(feed).toMatchObject({ format: 'rss', title: 'City Guide', kind: 'article' })
    expect(feed.items).toHaveLength(2)
    expect(feed.items[0]).toMatchObject({
      title: 'A bakery opens on Queen Street',
      url: 'https://city.example/2026/12/bakery/',
      author: 'Sam Lee',
      summary: 'Fresh bread & pastries.',
      publishedAt: '2026-12-12T20:00:00.000Z',
      thumbnail: 'https://cdn.city.example/a.jpg?w=1200&h=630'
    })
    expect(feed.items[0].contentHtml).toContain('<p>Fresh bread &amp; pastries.</p>')
    expect(feed.items[1].thumbnail).toBe('https://cdn.city.example/b.jpg')
    expect(feed.items.every((item) => !item.media)).toBe(true)
  })

  it('binds an undeclared media: prefix to Media RSS, so its images are kept', () => {
    const feed = parseFeed(
      rss(
        `<item><title>a</title><media:content url="https://cdn.example/a.jpg" medium="image"/></item>
         <item><title>b</title><media:thumbnail url="https://cdn.example/b-thumb.jpg"/></item>
         <item><title>c</title><media:content url="https://cdn.example/c.mp4" type="video/mp4" duration="61"/></item>`
      )
    )!
    expect(feed.items.map((i) => i.thumbnail)).toEqual([
      'https://cdn.example/a.jpg',
      'https://cdn.example/b-thumb.jpg',
      undefined
    ])
    expect(feed.items[2].media).toMatchObject({ kind: 'video', src: 'https://cdn.example/c.mp4' })
  })

  it('binds other known prefixes to their namespaces (content:, dc:, itunes:)', () => {
    const feed = parseFeed(
      rss(
        `<item><title>a</title><dc:creator>Ana</dc:creator><content:encoded>&lt;p&gt;Body&lt;/p&gt;</content:encoded>
           <enclosure url="https://cdn.example/a.mp3" type="audio/mpeg"/><itunes:duration>1:01</itunes:duration></item>`,
        '<itunes:author>Show</itunes:author>'
      )
    )!
    expect(feed.kind).toBe('podcast')
    expect(feed.items[0]).toMatchObject({ author: 'Ana', contentHtml: '<p>Body</p>' })
    expect(feed.items[0].media).toMatchObject({ kind: 'audio', durationSec: 61 })
  })

  it('parses past an unknown prefix and ignores its elements', () => {
    const feed = parseFeed(
      rss(
        `<item><foo:title>Wrong</foo:title><title>Right</title><foo:link>https://wrong.example/</foo:link><foo:bar>x</foo:bar></item>
         <item><constructor:title>Odd</constructor:title><title>Two</title></item>`
      )
    )!
    expect(feed.items.map((i) => [i.title, i.url])).toEqual([
      ['Right', ''],
      ['Two', '']
    ])
  })

  it('declares a prefix used only on an attribute', () => {
    const feed = parseFeed(
      rss(
        `<item xml:lang="en"><title>a</title><enclosure url="https://cdn.example/a.mp3" type="audio/mpeg" foo:size="3"/></item>`
      )
    )!
    expect(feed.items[0].media).toMatchObject({ kind: 'audio', src: 'https://cdn.example/a.mp3' })
  })

  it('leaves a prefix the feed declares alone, even bound to another namespace', () => {
    // One audio and one video item: the tie goes to podcast only if itunes: is Apple's namespace.
    const tie = `<item><title>a</title><enclosure url="https://cdn.example/a.mp3" type="audio/mpeg"/></item>
      <item><title>v</title><enclosure url="https://cdn.example/v.mp4" type="video/mp4"/><foo:bar/></item>`
    const otherItunes = parseFeed(
      rss(tie, '<itunes:author>Show</itunes:author>', 'xmlns:itunes="https://other.example/ns"')
    )!
    expect(otherItunes.items).toHaveLength(2)
    expect(otherItunes.kind).toBe('video')
    expect(parseFeed(rss(tie, '<itunes:author>Show</itunes:author>'))!.kind).toBe('podcast')

    const onChild = parseFeed(
      rss(
        `<item xmlns:media="https://other.example/ns"><title>a</title><media:thumbnail url="https://cdn.example/a.jpg"/></item>
         <item><title>b</title><foo:bar/></item>`
      )
    )!
    expect(onChild.items.map((i) => i.title)).toEqual(['a', 'b'])
  })

  it('never throws on odd markup, and still rejects pages and XML that are not feeds', () => {
    const odd = [
      rss(`<item><media:thumbnail url="https://cdn.example/a.jpg"/></item>
           <item xmlns:media="http://search.yahoo.com/mrss/"><media:thumbnail url="https://cdn.example/b.jpg"/></item>`),
      `<rss><channel><a:b c:d='x' "e><![CDATA[<z:y>]]><!-- <q:r> --></channel>`,
      `<rss><channel><:x/><a::b/><1a:b/><item a:="1"/></channel></rss>`,
      `<rss xmlns:a="x" a:b="1"><channel><a:b/></channel></rss>`,
      `<rss><channel>${'<p:q x:y="1">'.repeat(2000)}</channel></rss>`
    ]
    for (const doc of odd) expect(() => parseFeed(doc)).not.toThrow()

    expect(
      parseFeed(
        '<html xmlns="http://www.w3.org/1999/xhtml"><body><fb:like href="x"/><og:p>hi</og:p></body></html>'
      )
    ).toBeNull()
    expect(parseFeed('<foo:root><foo:item><title>x</title></foo:item></foo:root>')).toBeNull()
  })
})

describe('parseFeed: cleaning (R2)', () => {
  const FEED = rss('<item><title>One</title><link>https://s.example/1</link></item>')
  const titles = (raw: string): string[] | undefined => parseFeed(raw)?.items.map((i) => i.title)

  it('drops a PHP warning, HTML or blank lines before the document', () => {
    const php =
      '<br />\n<b>Warning</b>:  Undefined variable $x in <b>/var/www/feed.php</b> on line <b>3</b><br />\n'
    expect(titles(php + FEED)).toEqual(['One'])
    expect(titles('<html><body>oops</body></html>\n' + FEED)).toEqual(['One'])
    expect(titles('\n\n\n' + FEED)).toEqual(['One'])
    expect(titles('Deprecated: something\n' + FEED.replace('<?xml version="1.0"?>', ''))).toEqual([
      'One'
    ])
  })

  it('drops a second XML declaration that is not at the start', () => {
    expect(titles(`<?xml version="1.0" encoding="UTF-8"?>\n${FEED}`)).toEqual(['One'])
  })

  it('drops text, a script or comments after the closing root tag', () => {
    expect(titles(FEED + '\nsome trailing text')).toEqual(['One'])
    expect(titles(FEED + '<script>alert(1)</script>')).toEqual(['One'])
    expect(titles(FEED + '<!-- cached 0.1s --><script src="/x.js"></script>')).toEqual(['One'])
  })

  it('drops a UTF-8 byte-order mark that was decoded as Latin-1 (ï»¿)', () => {
    expect(titles('ï»¿' + FEED)).toEqual(['One'])
  })

  it('reads HTML entities in an RSS 0.91 feed with the Netscape DOCTYPE', () => {
    const feed = parseFeed(`<?xml version="1.0" encoding="ISO-8859-1"?>
<!DOCTYPE rss PUBLIC "-//Netscape Communications//DTD RSS 0.91//EN" "http://my.netscape.com/publish/formats/rss-0.91.dtd">
<rss version="0.91"><channel><title>Caf&eacute; &copy; 2026</title><link>https://s.example/</link>
<item><title>Cr&egrave;me &mdash; br&ucirc;l&eacute;e</title><link>https://s.example/1</link></item>
</channel></rss>`)!
    expect(feed.title).toBe('Café © 2026')
    expect(feed.items[0].title).toBe('Crème — brûlée')
  })

  it('drops character references XML forbids and raw U+FFFE / U+FFFF, also in CDATA', () => {
    const feed = parseFeed(
      rss(
        `<item><title>a&#0;b&#xD800;c&#x110000;d&#1;e&#x1F;f￾g￿h</title>
         <description><![CDATA[<p>x￾y￿z</p>]]></description></item>`
      )
    )!
    expect(feed.items[0].title).toBe('abcdefgh')
    expect(feed.items[0].contentHtml).toBe('<p>xyz</p>')
  })

  it('reads &#128;–&#159; as the Windows-1252 characters they were meant to be', () => {
    const feed = parseFeed(
      rss(
        `<item><title>It&#146;s &#147;new&#148; &#150; &#151; &#128;5 &#x92;</title></item>
         <item><title>a&#129;b&#141;c&#143;d&#144;e&#157;f</title></item>`
      )
    )!
    expect(feed.items.map((i) => i.title)).toEqual(['It’s “new” – — €5 ’', 'abcdef'])
  })

  it('keeps the first of a duplicated attribute, including a repeated xmlns:*', () => {
    const feed = parseFeed(
      `<?xml version="1.0"?><rss version="2.0" version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>T</title>
       <item><title>a</title><enclosure url="https://cdn.example/a.mp3" url="https://cdn.example/b.mp3" type="audio/mpeg"/>
       <media:thumbnail url="https://cdn.example/a.jpg"/></item></channel></rss>`
    )!
    expect(feed.items[0].media).toMatchObject({ kind: 'audio', src: 'https://cdn.example/a.mp3' })
    expect(feed.items[0].thumbnail).toBe('https://cdn.example/a.jpg')
  })
})

describe('parseFeed: salvage (R2, R7)', () => {
  const titles = (raw: string): string[] | undefined => parseFeed(raw)?.items.map((i) => i.title)
  const ITEMS = ['First', 'Second', 'Third']
  const THREE = rss(
    ITEMS.map(
      (t, i) =>
        `<item><title>${t} &amp; co</title><link>https://s.example/${i}</link><description><![CDATA[<p>${t} </item> body</p>]]></description></item>`
    ).join('\n')
  )

  it('reads the complete items of a feed cut at any position, and never throws', () => {
    let previous = 0
    for (let cut = 0; cut <= THREE.length; cut++) {
      const feed = parseFeed(THREE.slice(0, cut))
      const count = feed?.items.length ?? 0
      expect(count, `cut at ${cut}`).toBeGreaterThanOrEqual(previous)
      expect(feed?.items.map((i) => i.title) ?? [], `cut at ${cut}`).toEqual(
        ITEMS.slice(0, count).map((t) => `${t} & co`)
      )
      if (feed) expect(feed.title).toBe('T')
      previous = count
    }
    expect(previous).toBe(3)
    expect(parseFeed(THREE.slice(0, THREE.lastIndexOf('</channel>')))?.items).toHaveLength(3)
  })

  it('stays null when no item is complete', () => {
    expect(parseFeed(THREE.slice(0, THREE.indexOf('</item>')))).toBeNull()
    expect(parseFeed('<rss version="2.0"><channel><title>T</title>')).toBeNull()
  })

  it('reads the complete entries of a cut Atom feed and RSS 1.0 items', () => {
    const cutAtom = atom(
      '<entry><id>1</id><title>A</title></entry><entry><id>2</id><title>B</title></entry><entry><id>3</id><ti'
    )
    expect(titles(cutAtom)).toEqual(['A', 'B'])
    const rdf = `<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">
      <channel rdf:about="https://s.example/"><title>R</title><link>https://s.example/</link></channel>
      <item rdf:about="https://s.example/1"><title>One</title><link>https://s.example/1</link></item>
      <item rdf:about="https://s.example/2"><title>Two</title>`
    expect(parseFeed(rdf)).toMatchObject({ title: 'R', items: [{ title: 'One' }] })
  })

  it('keeps the complete items around mismatched or overlapping tags and a missing </item>', () => {
    expect(
      titles(
        rss('<item><title>A</title></item><item><title>B</bad></item><item><title>C</title></item>')
      )
    ).toEqual(['A', 'C'])
    expect(
      titles(
        rss(
          '<item><title>A</title></item><item><title><b>B</title></b></item><item><title>C</title></item>'
        )
      )
    ).toEqual(['A', 'C'])
    expect(
      titles(
        rss('<item><title>A</title><item><title>B</title></item><item><title>C</title></item>')
      )
    ).toEqual(['B', 'C'])
  })

  it('reads a feed with no </channel>', () => {
    expect(
      titles(
        '<rss version="2.0"><channel><title>T</title><item><title>A</title></item><item><title>B</title></item></rss>'
      )
    ).toEqual(['A', 'B'])
  })

  it('reads a feed cut off by the 5 MiB size cap quickly', () => {
    // The bulk is in an element the parser doesn't read, so the time measured is the repair and
    // salvage, not the reading of item bodies (jsdom's HTML parser is slow).
    const item = (i: number): string =>
      `<item><title>Item ${i}</title><link>https://s.example/${i}</link><description>Body ${i}</description><extra>${'x &amp; y '.repeat(1000)}</extra></item>\n`
    const body = rss(Array.from({ length: 600 }, (_, i) => item(i)).join(''))
    const cut = body.slice(0, 5 * 1024 * 1024)
    const started = performance.now()
    const feed = parseFeed(cut)!
    // ~0.7 s on a laptop, 2+ s on a loaded CI runner; quadratic repair would take far longer.
    expect(performance.now() - started).toBeLessThan(8000)
    const complete = cut.split('</item>').length - 1
    expect(feed.items).toHaveLength(complete)
    expect(feed.items.at(-1)?.title).toBe(`Item ${complete - 1}`)
  })

  it('still returns null for pages, empty text and XML that is not a feed', () => {
    expect(parseFeed('')).toBeNull()
    expect(parseFeed('<!doctype html><html><body><item>x</item></body></html>')).toBeNull()
    expect(parseFeed('<root><item><title>x</title></item></root')).toBeNull()
    expect(parseFeed('Warning: no feed here')).toBeNull()
  })
})

describe('parseFeed: core elements by namespace, not prefix (R3)', () => {
  const RDF_NS = 'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"'
  const DC_NS = 'xmlns:dc="http://purl.org/dc/elements/1.1/"'

  it('reads Atom written with an atom: prefix', () => {
    const feed = parseFeed(
      `<?xml version="1.0"?><atom:feed xmlns:atom="http://www.w3.org/2005/Atom">
        <atom:title>Prefixed Atom</atom:title><atom:link rel="alternate" href="https://pa.example/"/>
        <atom:entry><atom:id>tag:pa,1</atom:id><atom:title>Entry one</atom:title>
          <atom:link rel="alternate" href="https://pa.example/1"/>
          <atom:published>2026-12-01T10:00:00Z</atom:published>
          <atom:author><atom:name>Kim</atom:name></atom:author>
          <atom:content type="html">&lt;p&gt;Body one&lt;/p&gt;</atom:content></atom:entry>
      </atom:feed>`
    )!
    expect(feed).toMatchObject({
      format: 'atom',
      title: 'Prefixed Atom',
      siteUrl: 'https://pa.example/'
    })
    expect(feed.items).toHaveLength(1)
    expect(feed.items[0]).toMatchObject({
      guid: 'tag:pa,1',
      title: 'Entry one',
      url: 'https://pa.example/1',
      publishedAt: '2026-12-01T10:00:00.000Z',
      author: 'Kim',
      contentHtml: '<p>Body one</p>'
    })
  })

  it('reads RSS 1.0 written with an rss: prefix', () => {
    const feed = parseFeed(
      `<?xml version="1.0"?><rdf:RDF ${RDF_NS} ${DC_NS} xmlns:rss="http://purl.org/rss/1.0/">
        <rss:channel rdf:about="https://pr.example/"><rss:title>Prefixed RDF</rss:title>
          <rss:link>https://pr.example/</rss:link></rss:channel>
        <rss:item rdf:about="https://pr.example/1"><rss:title>Uno</rss:title>
          <rss:link>https://pr.example/1</rss:link><rss:description>First body</rss:description>
          <dc:date>2026-01-02T03:04:05Z</dc:date></rss:item>
      </rdf:RDF>`
    )!
    expect(feed).toMatchObject({
      format: 'rss',
      title: 'Prefixed RDF',
      siteUrl: 'https://pr.example/'
    })
    expect(feed.items).toHaveLength(1)
    expect(feed.items[0]).toMatchObject({
      title: 'Uno',
      url: 'https://pr.example/1',
      publishedAt: '2026-01-02T03:04:05.000Z',
      contentHtml: 'First body'
    })
  })

  it('reads RSS 1.1, whose items sit in the channel’s <items>', () => {
    const feed = parseFeed(
      `<?xml version="1.0"?><Channel xmlns="http://purl.org/net/rss1.1#" xmlns:p="http://www.w3.org/1999/02/22-rdf-syntax-ns#" ${DC_NS} p:about="https://r11.example/">
        <title>RSS 1.1</title><link>https://r11.example/</link><description>Eleven</description>
        <items p:parseType="Collection">
          <item p:about="https://r11.example/1"><title>One</title><link>https://r11.example/1</link>
            <description>One body</description><dc:date>2026-03-04T05:06:07Z</dc:date></item>
          <item p:about="https://r11.example/2"><title>Two</title><link>https://r11.example/2</link>
            <description>Two body</description></item>
        </items>
      </Channel>`
    )!
    expect(feed).toMatchObject({ format: 'rss', title: 'RSS 1.1', siteUrl: 'https://r11.example/' })
    expect(feed.items).toHaveLength(2)
    expect(feed.items[0]).toMatchObject({
      title: 'One',
      url: 'https://r11.example/1',
      publishedAt: '2026-03-04T05:06:07.000Z',
      contentHtml: 'One body'
    })
    expect(feed.items[1].title).toBe('Two')
  })

  it('reads upper-case element names', () => {
    const feed = parseFeed(
      `<RSS VERSION="2.0"><CHANNEL><TITLE>Loud</TITLE><LINK>https://loud.example/</LINK>
        <ITEM><TITLE>Shout</TITLE><LINK>https://loud.example/1</LINK><GUID>loud-1</GUID>
          <PUBDATE>Mon, 02 Mar 2026 10:00:00 GMT</PUBDATE><DESCRIPTION>Loud body</DESCRIPTION></ITEM>
      </CHANNEL></RSS>`
    )!
    expect(feed).toMatchObject({ format: 'rss', title: 'Loud', siteUrl: 'https://loud.example/' })
    expect(feed.items).toHaveLength(1)
    expect(feed.items[0]).toMatchObject({
      guid: 'loud-1',
      title: 'Shout',
      url: 'https://loud.example/1',
      publishedAt: '2026-03-02T10:00:00.000Z',
      contentHtml: 'Loud body'
    })
  })

  it('reads mixed-case element names inside a lower-case document', () => {
    const feed = parseFeed(
      rss(
        `<Item><Title>Mixed</Title><Link>https://s.example/m</Link>
          <PubDate>Tue, 03 Mar 2026 11:30:00 GMT</PubDate><Description>Mixed body</Description></Item>`
      )
    )!
    expect(feed.items).toHaveLength(1)
    expect(feed.items[0]).toMatchObject({
      title: 'Mixed',
      url: 'https://s.example/m',
      publishedAt: '2026-03-03T11:30:00.000Z',
      contentHtml: 'Mixed body'
    })
  })

  it('still reads RSS 2.0 in a default namespace', () => {
    const feed = parseFeed(
      `<rss version="2.0" xmlns="http://backend.userland.com/rss2"><channel><title>Userland</title>
        <link>https://u.example/</link><item><title>U</title><link>https://u.example/1</link></item>
      </channel></rss>`
    )!
    expect(feed).toMatchObject({ title: 'Userland', siteUrl: 'https://u.example/' })
    expect(feed.items[0]).toMatchObject({ title: 'U', url: 'https://u.example/1' })
  })

  it('does not take a foreign-namespace look-alike for a core element', () => {
    const feed = parseFeed(
      rss(
        `<item><media:title>Caption</media:title><dc:title>Dublin</dc:title>
          <title xmlns="http://search.yahoo.com/mrss/">Default foreign</title>
          <link>https://s.example/1</link></item>`,
        '',
        `${MEDIA_NS} ${DC_NS}`
      )
    )!
    expect(feed.items[0].title).not.toMatch(/Caption|Dublin|Default foreign/)
  })

  it('does not take an atom:link for the channel link of an RSS 2.0 feed', () => {
    const feed = parseFeed(
      `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>T</title>
        <atom:link href="https://s.example/feed.xml" rel="self"/>
        <link xmlns="http://www.w3.org/2005/Atom" href="https://s.example/feed.xml" rel="hub"/>
        <link>https://s.example/</link>
        <item><atom:title>Not this</atom:title><title>This</title><link>https://s.example/1</link></item>
      </channel></rss>`
    )!
    expect(feed.siteUrl).toBe('https://s.example/')
    expect(feed.items[0].title).toBe('This')
  })

  it('does not take a media:title for an Atom entry’s title, with or without a prefix', () => {
    const plain = parseFeed(
      atom(
        '<entry><media:title>Caption</media:title><link href="https://s.example/1"/></entry>',
        MEDIA_NS
      )
    )!
    expect(plain.items[0].title).not.toBe('Caption')
    const prefixed = parseFeed(
      `<atom:feed xmlns:atom="http://www.w3.org/2005/Atom" ${MEDIA_NS}><atom:title>T</atom:title>
        <atom:entry><media:title>Caption</media:title><atom:link href="https://s.example/1"/></atom:entry>
      </atom:feed>`
    )!
    expect(prefixed.items).toHaveLength(1)
    expect(prefixed.items[0].title).not.toBe('Caption')
    expect(prefixed.items[0].url).toBe('https://s.example/1')
  })

  it('still returns null for pages and XML that is not a feed, including a bare <channel>', () => {
    expect(parseFeed('<!doctype html><html><head><title>Hi</title></head></html>')).toBeNull()
    expect(parseFeed('<root><item><title>x</title></item></root>')).toBeNull()
    expect(parseFeed('<channel><item><title>x</title></item></channel>')).toBeNull()
    expect(
      parseFeed('<Channel xmlns="http://example.com/other#"><items><item/></items></Channel>')
    ).toBeNull()
    expect(parseFeed('<CHANNEL><ITEM><TITLE>x</TITLE></ITEM></CHANNEL>')).toBeNull()
  })
})

describe('parseFeed: dates', () => {
  const DC = 'xmlns:dc="http://purl.org/dc/elements/1.1/"'
  const rss = (item: string, ns = ''): string =>
    `<rss version="2.0" ${ns}><channel><title>T</title><link>https://d.example/</link><item><title>One</title><link>https://d.example/1</link>${item}</item></channel></rss>`
  const when = (xml: string): string => parseFeed(xml)!.items[0].publishedAt

  it('falls through a garbage pubDate to a valid dc:date', () => {
    expect(when(rss('<pubDate>soon</pubDate><dc:date>2026-01-02T03:04:05Z</dc:date>', DC))).toBe(
      '2026-01-02T03:04:05.000Z'
    )
  })

  it('reads a pubDate with a zone abbreviation and a non-English month', () => {
    expect(when(rss('<pubDate>Di, 10 Okt. 2017 10:00:00 MESZ</pubDate>'))).toBe(
      '2017-10-10T08:00:00.000Z'
    )
  })

  it('reads a zone-less pubDate as UTC', () => {
    expect(when(rss('<pubDate>Mon, 02 Jan 2006 15:04:05</pubDate>'))).toBe(
      '2006-01-02T15:04:05.000Z'
    )
  })

  it('gives an empty date for a far-future pubDate when nothing else reads', () => {
    expect(when(rss('<pubDate>Mon, 02 Jan 2090 15:04:05 GMT</pubDate>'))).toBe('')
  })

  it('reads atom:published and atom:updated inside RSS, in order', () => {
    const ns = 'xmlns:atom="http://www.w3.org/2005/Atom"'
    expect(when(rss('<atom:updated>2026-02-03T04:05:06Z</atom:updated>', ns))).toBe(
      '2026-02-03T04:05:06.000Z'
    )
    expect(
      when(
        rss(
          '<atom:updated>2026-02-03T04:05:06Z</atom:updated><atom:published>2026-02-01T00:00:00Z</atom:published>',
          ns
        )
      )
    ).toBe('2026-02-01T00:00:00.000Z')
  })

  it('reads a10:updated, declared or not', () => {
    expect(
      when(
        rss(
          '<a10:updated>2026-03-04T05:06:07Z</a10:updated>',
          'xmlns:a10="http://www.w3.org/2005/Atom"'
        )
      )
    ).toBe('2026-03-04T05:06:07.000Z')
    expect(when(rss('<a10:updated>2026-03-04T05:06:07Z</a10:updated>'))).toBe(
      '2026-03-04T05:06:07.000Z'
    )
  })

  it('tries every Atom date element until one reads', () => {
    const entry = (dates: string): string =>
      atom(`<entry><title>E</title><link href="https://s.example/1"/>${dates}</entry>`)
    expect(when(entry('<published>never</published><updated>2026-04-05T06:07:08Z</updated>'))).toBe(
      '2026-04-05T06:07:08.000Z'
    )
    expect(when(entry('<updated>x</updated><issued>2026-04-05T06:07:08Z</issued>'))).toBe(
      '2026-04-05T06:07:08.000Z'
    )
    expect(when(entry('<modified>2026-04-05T06:07:08Z</modified>'))).toBe(
      '2026-04-05T06:07:08.000Z'
    )
    expect(when(entry('<created>2026-04-05T06:07:08Z</created>'))).toBe('2026-04-05T06:07:08.000Z')
  })

  it('reads a dc:date in an Atom entry as a last resort', () => {
    expect(
      when(
        atom(
          '<entry><title>E</title><link href="https://s.example/1"/><dc:date>2026-05-06T07:08:09Z</dc:date></entry>',
          DC
        )
      )
    ).toBe('2026-05-06T07:08:09.000Z')
  })

  it('tries JSON Feed date_published, date_modified, then date', () => {
    const json = (item: Record<string, unknown>): string =>
      JSON.stringify({
        version: 'https://jsonfeed.org/version/1.1',
        title: 'T',
        items: [{ id: '1', url: 'https://j.example/1', ...item }]
      })
    expect(when(json({ date_published: 'bogus', date_modified: '2026-06-07T08:09:10Z' }))).toBe(
      '2026-06-07T08:09:10.000Z'
    )
    expect(when(json({ date: '2026-06-07T08:09:10Z' }))).toBe('2026-06-07T08:09:10.000Z')
    expect(when(json({ date_published: 'Mon, 02 Jan 2006 15:04:05 EST' }))).toBe(
      '2006-01-02T20:04:05.000Z'
    )
  })
})

describe('parseFeed: titles (R4)', () => {
  const first = (xml: string) => parseFeed(xml)!.items[0]
  const item = (inner: string): string =>
    rss(`<item><link>https://t.example/1</link>${inner}</item>`)
  const entry = (inner: string): string =>
    atom(`<entry><id>e1</id><link href="https://t.example/1"/>${inner}</entry>`)

  it('keeps an escaped tag name in an RSS title as text', () => {
    expect(first(item('<title>Using the &lt;template&gt; element</title>')).title).toBe(
      'Using the <template> element'
    )
  })

  it('keeps a tag name in an Atom text title as text, with or without type="text"', () => {
    expect(first(entry('<title>Using the &lt;dialog&gt; element</title>')).title).toBe(
      'Using the <dialog> element'
    )
    expect(first(entry('<title type="text">A &lt;b&gt; &amp;amp; tag</title>')).title).toBe(
      'A <b> &amp; tag'
    )
  })

  it('reads an Atom html title as HTML and an xhtml title as its text', () => {
    expect(
      first(entry('<title type="html">Bold &lt;b&gt;move&lt;/b&gt; &amp;amp; more</title>')).title
    ).toBe('Bold move & more')
    expect(
      first(
        entry(
          '<title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">Using the <code>&lt;dialog&gt;</code> element</div></title>'
        )
      ).title
    ).toBe('Using the <dialog> element')
  })

  it('still strips known inline markup from an RSS title', () => {
    expect(first(item('<title><![CDATA[<b>Bold</b> text]]></title>')).title).toBe('Bold text')
    expect(first(item('<title>&lt;em&gt;Big&lt;/em&gt; news &amp;amp; more</title>')).title).toBe(
      'Big news & more'
    )
  })

  it('titles an untitled item with the start of its text, cut on a word', () => {
    const body =
      '<p>Just shipped a tiny change to the feed reader that fixes a long-standing annoyance with titles in microblog feeds.</p>'
    const title = first(item(`<description><![CDATA[${body}]]></description>`)).title
    expect(title).toBe('Just shipped a tiny change to the feed reader that fixes a long-standing…')
    expect(title.length).toBeLessThanOrEqual(81)
    expect(first(item('<title>  </title><description>Short note.</description>')).title).toBe(
      'Short note.'
    )
    expect(
      first(entry('<content type="html">&lt;p&gt;An Atom note.&lt;/p&gt;</content>')).title
    ).toBe('An Atom note.')
    const json = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'J',
      items: [{ id: '1', content_text: 'A JSON note.' }]
    })
    expect(first(json).title).toBe('A JSON note.')
  })

  it('leaves the title empty when an untitled item has no text either', () => {
    expect(first(item('<description></description>')).title).toBe('')
  })
})

describe('parseFeed: links (R4)', () => {
  const ATOM_NS = 'xmlns:atom="http://www.w3.org/2005/Atom"'
  const url = (xml: string): string => parseFeed(xml)!.items[0].url
  const item = (inner: string, ns = ''): string =>
    rss(`<item><title>One</title>${inner}</item>`, '', ns)

  it('trims an RSS link and removes whitespace inside it', () => {
    expect(url(item('<link>\n  https://l.example/a\n  /b  </link>'))).toBe('https://l.example/a/b')
  })

  it('falls back to a permalink guid', () => {
    expect(url(item('<guid>https://l.example/g</guid>'))).toBe('https://l.example/g')
    expect(url(item('<guid isPermaLink="true">https://l.example/g</guid>'))).toBe(
      'https://l.example/g'
    )
    expect(url(item('<guid isPermaLink="false">https://l.example/g</guid>'))).toBe('')
    expect(url(item('<guid>tag:l.example,2026:1</guid>'))).toBe('')
  })

  it('falls back to an atom:link rel="alternate" in an RSS item, declared or not', () => {
    expect(url(item('<atom:link rel="alternate" href="https://l.example/alt"/>', ATOM_NS))).toBe(
      'https://l.example/alt'
    )
    expect(url(item('<atom:link rel="alternate" href="https://l.example/alt"/>'))).toBe(
      'https://l.example/alt'
    )
    expect(url(item('<atom:link rel="self" href="https://l.example/self"/>', ATOM_NS))).toBe('')
  })

  it('prefers <link> over a guid and a guid over an atom:link', () => {
    expect(
      url(
        item(
          '<atom:link rel="alternate" href="https://l.example/alt"/><guid>https://l.example/g</guid><link>https://l.example/l</link>',
          ATOM_NS
        )
      )
    ).toBe('https://l.example/l')
    expect(
      url(
        item(
          '<atom:link rel="alternate" href="https://l.example/alt"/><guid>https://l.example/g</guid>',
          ATOM_NS
        )
      )
    ).toBe('https://l.example/g')
  })

  it('never takes an enclosure or media:content for the link', () => {
    expect(
      url(
        item(
          '<enclosure url="https://l.example/a.mp3" type="audio/mpeg"/><media:content url="https://l.example/v.mp4" type="video/mp4"/>',
          MEDIA_NS
        )
      )
    ).toBe('')
  })

  const entry = (links: string): string =>
    atom(`<entry><id>e1</id><title>E</title>${links}</entry>`)

  it('prefers an Atom text/html alternate over other alternates', () => {
    expect(
      url(
        entry(
          '<link rel="alternate" type="application/pdf" href="https://l.example/e.pdf"/><link rel="alternate" type="text/html" href="https://l.example/e"/>'
        )
      )
    ).toBe('https://l.example/e')
    expect(
      url(
        entry(
          '<link rel="alternate" type="application/pdf" href="https://l.example/e.pdf"/><link rel="alternate" type="application/xhtml+xml" href="https://l.example/x"/>'
        )
      )
    ).toBe('https://l.example/x')
  })

  it('understands a full-IRI rel and a missing rel', () => {
    expect(
      url(
        entry(
          '<link rel="self" href="https://l.example/self"/><link rel="http://www.iana.org/assignments/relation/alternate" href="https://l.example/iri"/>'
        )
      )
    ).toBe('https://l.example/iri')
    expect(
      url(
        entry('<link rel="replies" href="https://l.example/c"/><link href="https://l.example/n"/>')
      )
    ).toBe('https://l.example/n')
  })

  it('falls back to the first Atom link that is not self, edit, enclosure, replies or related', () => {
    expect(
      url(
        entry(
          '<link rel="self" href="https://l.example/self"/><link rel="edit" href="https://l.example/edit"/><link rel="enclosure" href="https://l.example/a.mp3"/><link rel="replies" href="https://l.example/c"/><link rel="related" href="https://l.example/r"/><link rel="via" href="https://l.example/via"/>'
        )
      )
    ).toBe('https://l.example/via')
    expect(url(entry('<link rel="self" href="https://l.example/self"/>'))).toBe('')
  })
})

describe('parseFeed: ids (R4)', () => {
  const items = (xml: string) => parseFeed(xml)!.items

  it('gives items with no guid, link or title a stable id from their content', () => {
    const xml = rss(
      '<item><description>First note.</description><pubDate>Mon, 02 Mar 2026 10:00:00 GMT</pubDate></item>' +
        '<item><description>Second note.</description><pubDate>Mon, 02 Mar 2026 11:00:00 GMT</pubDate></item>'
    )
    const [a, b] = items(xml)
    expect(a.guid).not.toBe('')
    expect(b.guid).not.toBe('')
    expect(a.guid).not.toBe(b.guid)
    expect(items(xml).map((i) => i.guid)).toEqual([a.guid, b.guid])
  })

  it('tells apart untitled media items by their media address', () => {
    const [a, b] = items(
      rss(
        '<item><enclosure url="https://i.example/1.mp3" type="audio/mpeg"/></item><item><enclosure url="https://i.example/2.mp3" type="audio/mpeg"/></item>'
      )
    )
    expect(a.guid).not.toBe('')
    expect(a.guid).not.toBe(b.guid)
  })

  it('does the same for Atom entries and JSON Feed items', () => {
    const [a, b] = items(
      atom('<entry><summary>One.</summary></entry><entry><summary>Two.</summary></entry>')
    )
    expect(a.guid).not.toBe('')
    expect(a.guid).not.toBe(b.guid)
    const [c, d] = items(
      JSON.stringify({
        version: 'https://jsonfeed.org/version/1.1',
        title: 'J',
        items: [{ content_text: 'One.' }, { content_text: 'Two.' }]
      })
    )
    expect(c.guid).not.toBe('')
    expect(c.guid).not.toBe(d.guid)
  })

  it('keeps the id of an item with a guid, link or title as it was', () => {
    const [g, l, t] = items(
      rss(
        '<item><guid>g-1</guid><link>https://i.example/1</link></item>' +
          '<item><link>https://i.example/2</link><title>Two</title></item>' +
          '<item><title>Three</title><description>Body.</description></item>'
      )
    )
    expect(g.guid).toBe('g-1')
    expect(l.guid).toBe('https://i.example/2')
    expect(t.guid).toBe('Three')
  })
})

describe('parseFeed: authors (R4)', () => {
  const DC = 'xmlns:dc="http://purl.org/dc/elements/1.1/"'
  const author = (xml: string): string | undefined => parseFeed(xml)!.items[0].author
  const item = (inner: string, channel = '', ns = ''): string =>
    rss(`<item><title>One</title><link>https://a.example/1</link>${inner}</item>`, channel, ns)

  it('reads RSS author as "email (Name)", "Name <email>" or a bare email', () => {
    expect(author(item('<author>ana@a.example (Ana Ruiz)</author>'))).toBe('Ana Ruiz')
    expect(author(item('<author>Ana Ruiz &lt;ana@a.example&gt;</author>'))).toBe('Ana Ruiz')
    expect(author(item('<author>ana@a.example</author>'))).toBe('ana@a.example')
  })

  it('reads dc:creator first, then author', () => {
    expect(
      author(item('<author>x@a.example (X)</author><dc:creator>Dee</dc:creator>', '', DC))
    ).toBe('Dee')
  })

  it('reads itunes:author on the item, then on the channel', () => {
    expect(author(item('<itunes:author>Host</itunes:author>', '', ITUNES_NS))).toBe('Host')
    expect(author(item('', '<itunes:author>Show Host</itunes:author>', ITUNES_NS))).toBe(
      'Show Host'
    )
    expect(
      author(
        item(
          '<itunes:author>Guest</itunes:author>',
          '<itunes:author>Show</itunes:author>',
          ITUNES_NS
        )
      )
    ).toBe('Guest')
  })

  it('lets an Atom entry inherit its source’s, then the feed’s author', () => {
    const feed = (entries: string): string =>
      `<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><author><name>Feed Author</name></author>${entries}</feed>`
    expect(author(feed('<entry><id>1</id><title>E</title></entry>'))).toBe('Feed Author')
    expect(
      author(feed('<entry><id>1</id><title>E</title><author><name>Own</name></author></entry>'))
    ).toBe('Own')
    expect(
      author(
        feed(
          '<entry><id>1</id><title>E</title><source><author><name>Source Author</name></author></source></entry>'
        )
      )
    ).toBe('Source Author')
    expect(
      author(
        atom(
          '<entry><id>1</id><title>E</title><source><author><name>Source Author</name></author></source></entry>'
        )
      )
    ).toBe('Source Author')
  })

  it('lets a JSON Feed item inherit the feed’s author or authors', () => {
    const json = (feed: Record<string, unknown>, item: Record<string, unknown>): string =>
      JSON.stringify({
        version: 'https://jsonfeed.org/version/1.1',
        title: 'J',
        ...feed,
        items: [{ id: '1', ...item }]
      })
    expect(author(json({ authors: [{ name: 'Feed A' }] }, {}))).toBe('Feed A')
    expect(author(json({ author: { name: 'Feed B' } }, {}))).toBe('Feed B')
    expect(author(json({ authors: [{ name: 'Feed A' }] }, { author: { name: 'Own' } }))).toBe('Own')
    expect(author(json({}, { authors: [{ name: 'Own' }] }))).toBe('Own')
  })

  it('leaves the author undefined when nothing names one', () => {
    expect(author(item(''))).toBeUndefined()
  })
})

describe('parseFeed: bodies (R5)', () => {
  const CONTENT_NS = 'xmlns:content="http://purl.org/rss/1.0/modules/content/"'
  const XHTML = 'xmlns="http://www.w3.org/1999/xhtml"'
  const first = (xml: string, base?: string) => parseFeed(xml, base)!.items[0]
  const body = (xml: string, base?: string): string => first(xml, base).contentHtml
  const item = (inner: string, ns = ''): string =>
    rss(`<item><title>t</title><link>https://t.example/posts/1</link>${inner}</item>`, '', ns)
  const entry = (inner: string, ns = ''): string =>
    atom(
      `<entry><id>e1</id><title>t</title><link href="https://t.example/posts/1"/>${inner}</entry>`,
      ns
    )
  /** What a reader sees of a body: its text once parsed as HTML. */
  const shown = (html: string): string =>
    new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body.textContent ?? ''

  describe('markup inlined unescaped', () => {
    it('keeps markup inside an RSS description as markup', () => {
      const found = first(
        item(
          '<description>Hello <b>world</b> and <a href="https://x.example/">a link</a></description>'
        )
      )
      expect(found.contentHtml).toBe(
        'Hello <b>world</b> and <a href="https://x.example/">a link</a>'
      )
      expect(found.summary).toBe('Hello world and a link')
    })

    it('keeps markup inside content:encoded as markup, void elements included', () => {
      expect(
        body(
          item(
            '<content:encoded><p>One</p><p>Two <img src="https://x.example/i.png"/><br/>end</p></content:encoded>',
            CONTENT_NS
          )
        )
      ).toBe('<p>One</p><p>Two <img src="https://x.example/i.png"><br>end</p>')
    })

    it('keeps several top-level XHTML elements and leading text, with no wrapping div', () => {
      expect(
        body(
          entry(`<content type="xhtml"><p ${XHTML}>One</p><p ${XHTML}>Two<br/>more</p></content>`)
        )
      ).toBe('<p>One</p><p>Two<br>more</p>')
      expect(
        body(entry(`<content type="xhtml">Lead text <em ${XHTML}>here</em> &amp; after</content>`))
      ).toBe('Lead text <em>here</em> &amp; after')
    })

    it('reads application/xhtml+xml content and an xhtml summary the same way', () => {
      expect(
        body(
          entry(
            `<content type="application/xhtml+xml"><p ${XHTML}>A</p><p ${XHTML}>B</p></content>`
          )
        )
      ).toBe('<p>A</p><p>B</p>')
      expect(
        body(entry(`<summary type="xhtml"><p ${XHTML}>S1</p><p ${XHTML}>S2</p></summary>`))
      ).toBe('<p>S1</p><p>S2</p>')
    })

    it('reads XHTML written with a prefix as plain HTML elements', () => {
      expect(
        body(
          entry(
            '<content type="xhtml"><x:div xmlns:x="http://www.w3.org/1999/xhtml"><x:p>Hi <x:b>there</x:b></x:p></x:div></content>'
          )
        )
      ).toBe('<p>Hi <b>there</b></p>')
    })

    it('still gives the inner markup of a single wrapping div, as before', () => {
      expect(body(entry(`<content type="xhtml"><div ${XHTML}><p>Kept</p></div></content>`))).toBe(
        `<p ${XHTML}>Kept</p>`
      )
    })
  })

  describe('Atom content types', () => {
    it('treats content with no type that holds escaped HTML as HTML', () => {
      expect(body(entry('<content>&lt;p&gt;Hi &lt;b&gt;there&lt;/b&gt;&lt;/p&gt;</content>'))).toBe(
        '<p>Hi <b>there</b></p>'
      )
    })

    it('reads type="HTML" and "TEXT/HTML" in any case as HTML', () => {
      expect(body(entry('<content type="HTML">&lt;p&gt;Big&lt;/p&gt;</content>'))).toBe(
        '<p>Big</p>'
      )
      expect(body(entry('<content type="Text/HTML">&lt;p&gt;Mixed&lt;/p&gt;</content>'))).toBe(
        '<p>Mixed</p>'
      )
    })

    it('reads text and text/plain content, and untyped plain text, as text', () => {
      expect(body(entry('<content type="text">A &lt;b&gt; tag</content>'))).toBe(
        '<p>A &lt;b&gt; tag</p>'
      )
      expect(body(entry('<content type="text/plain">Plain &lt;i&gt;</content>'))).toBe(
        '<p>Plain &lt;i&gt;</p>'
      )
      expect(body(entry('<content>Just words</content>'))).toBe('<p>Just words</p>')
    })

    it('ignores base64 and other non-text content instead of showing it as text', () => {
      expect(body(entry('<content type="image/png">iVBORw0KGgoAAAANSUhEUg==</content>'))).toBe('')
      expect(
        body(
          entry('<content type="application/octet-stream">AAECAwQ=</content><summary>S</summary>')
        )
      ).toBe('<p>S</p>')
    })

    it('reads Atom 0.3 modes: base64 ignored, escaped as HTML, xml as markup', () => {
      const old = (inner: string): string =>
        `<feed version="0.3" xmlns="http://purl.org/atom/ns#"><title>T</title><entry><id>1</id><title>t</title>${inner}</entry></feed>`
      expect(body(old('<content type="text/html" mode="base64">PHA+SGk8L3A+</content>'))).toBe('')
      expect(body(old('<content mode="escaped">&lt;p&gt;Esc&lt;/p&gt;</content>'))).toBe(
        '<p>Esc</p>'
      )
      expect(
        body(
          old(
            `<content type="application/xhtml+xml" mode="xml"><p ${XHTML}>X1</p><p ${XHTML}>X2</p></content>`
          )
        )
      ).toBe('<p>X1</p><p>X2</p>')
    })
  })

  describe('plain-text descriptions', () => {
    it('keeps paragraph breaks and line breaks', () => {
      const found = first(
        item('<description>First paragraph.\n\nSecond, line one\nline two</description>')
      )
      expect(found.contentHtml).toBe(
        '<p>First paragraph.</p>\n<p>Second, line one<br>\nline two</p>'
      )
      expect(found.summary).toBe('First paragraph. Second, line one line two')
    })

    it('shows a bare < before a space or a digit as text', () => {
      const found = first(item('<description>So 3 &lt; 5, and &lt;3 to all</description>'))
      expect(shown(found.contentHtml)).toBe('So 3 < 5, and <3 to all')
      expect(found.summary).toBe('So 3 < 5, and <3 to all')
    })

    it('shows a bare < before a letter that opens no HTML tag as text', () => {
      const found = first(item('<description>Use x &lt;y when &lt;z is set</description>'))
      expect(shown(found.contentHtml)).toBe('Use x <y when <z is set')
      expect(found.summary).toBe('Use x <y when <z is set')
    })

    it('leaves a description that holds HTML as HTML', () => {
      expect(
        body(item('<description>&lt;p&gt;Hi&lt;/p&gt;\n&lt;p&gt;There&lt;/p&gt;</description>'))
      ).toBe('<p>Hi</p>\n<p>There</p>')
      expect(body(item('<description>Caf&amp;eacute;\n\nnews</description>'))).toBe(
        'Caf&eacute;\n\nnews'
      )
      expect(body(item('<description>Short note.</description>'))).toBe('Short note.')
    })
  })

  describe('missing bodies', () => {
    it('falls back to itunes:summary, then itunes:subtitle, then media:description', () => {
      const ns = `${ITUNES_NS} ${MEDIA_NS}`
      const all =
        '<itunes:summary>From summary</itunes:summary><itunes:subtitle>From subtitle</itunes:subtitle><media:description>From media</media:description>'
      const found = first(item(`<description></description>${all}`, ns))
      expect(found.contentHtml).toBe('<p>From summary</p>')
      expect(found.summary).toBe('From summary')
      expect(
        body(
          item(
            '<itunes:subtitle>From subtitle</itunes:subtitle><media:description>From media</media:description>',
            ns
          )
        )
      ).toBe('<p>From subtitle</p>')
      expect(body(item('<media:description>From media</media:description>', ns))).toBe(
        '<p>From media</p>'
      )
      const grouped = first(
        item('<media:group><media:description>In a group</media:description></media:group>', ns)
      )
      expect(grouped.contentHtml).toBe('<p>In a group</p>')
      expect(grouped.summary).toBe('In a group')
    })

    it('reads a media:description of type html as HTML', () => {
      expect(
        body(
          item(
            '<media:description type="html">&lt;p&gt;Rich&lt;/p&gt;</media:description>',
            MEDIA_NS
          )
        )
      ).toBe('<p>Rich</p>')
    })

    it('does the same for an Atom entry with no content or summary', () => {
      const found = first(entry('<itunes:summary>Episode notes</itunes:summary>', ITUNES_NS))
      expect(found.contentHtml).toBe('<p>Episode notes</p>')
      expect(found.summary).toBe('Episode notes')
    })

    it('falls back to a JSON Feed summary', () => {
      const json = JSON.stringify({
        version: 'https://jsonfeed.org/version/1.1',
        title: 'J',
        items: [{ id: '1', url: 'https://j.example/1', summary: 'Only a summary' }]
      })
      expect(first(json)).toMatchObject({
        contentHtml: '<p>Only a summary</p>',
        summary: 'Only a summary'
      })
    })
  })

  describe('relative addresses in a body', () => {
    const MIXED =
      '<p><img src="img/a.png"> <a href="/about">About</a> <a href="#fn1">1</a> <img src="//cdn.example/b.png"> <video poster="p.jpg" src="v.mp4"></video> <img srcset="s1.png 1x, https://o.example/s2.png 2x"> <a href="javascript:alert(1)">x</a> <img src="data:image/png;base64,AAA"></p>'
    const attrs = (html: string, selector: string, name: string): (string | null)[] =>
      Array.from(
        new DOMParser()
          .parseFromString(`<body>${html}</body>`, 'text/html')
          .querySelectorAll(selector)
      ).map((el) => el.getAttribute(name))

    it('resolves src, href, poster and srcset against the item address', () => {
      const html = body(item(`<description><![CDATA[${MIXED}]]></description>`))
      expect(attrs(html, 'img', 'src')).toEqual([
        'https://t.example/posts/img/a.png',
        'https://cdn.example/b.png',
        null,
        'data:image/png;base64,AAA'
      ])
      expect(attrs(html, 'a', 'href')).toEqual([
        'https://t.example/about',
        '#fn1',
        'javascript:alert(1)'
      ])
      expect(attrs(html, 'video', 'poster')).toEqual(['https://t.example/posts/p.jpg'])
      expect(attrs(html, 'video', 'src')).toEqual(['https://t.example/posts/v.mp4'])
      expect(attrs(html, 'img[srcset]', 'srcset')).toEqual([
        'https://t.example/posts/s1.png 1x, https://o.example/s2.png 2x'
      ])
    })

    it('keeps a srcset address that holds commas when resolving the rest', () => {
      const cdn =
        'https://res.cloudinary.com/x/image/fetch/f_auto,q_80/w_400/https://f.example/a.png'
      const html = body(
        item(`<description><![CDATA[<img srcset="${cdn} 400w,\n/local.png 800w">]]></description>`)
      )
      expect(attrs(html, 'img[srcset]', 'srcset')).toEqual([
        `${cdn} 400w, https://t.example/local.png 800w`
      ])
    })

    it('makes a protocol-relative address http when the item is http', () => {
      const xml = rss(
        '<item><title>t</title><link>http://h.example/1</link><description><![CDATA[<img src="//cdn.example/b.png">]]></description></item>'
      )
      expect(attrs(body(xml), 'img', 'src')).toEqual(['http://cdn.example/b.png'])
    })

    it('falls back to the feed address when the item has none', () => {
      const xml = rss(
        '<item><title>t</title><description><![CDATA[<img src="a.png">]]></description></item>'
      )
      expect(attrs(body(xml, 'https://s.example/feeds/main.xml'), 'img', 'src')).toEqual([
        'https://s.example/feeds/a.png'
      ])
      expect(attrs(body(xml), 'img', 'src')).toEqual(['a.png'])
    })

    it('uses xml:base when the feed declares one', () => {
      const xml = `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://b.example/blog/"><title>B</title>
        <entry><id>1</id><title>E</title><link href="https://other.example/post"/>
        <content type="html">&lt;img src="a.png"&gt;</content></entry></feed>`
      expect(attrs(body(xml), 'img', 'src')).toEqual(['https://b.example/blog/a.png'])
    })

    it('resolves inline XHTML, JSON Feed bodies and the thumbnail taken from the body', () => {
      expect(
        body(
          entry(
            `<content type="xhtml"><p ${XHTML}><a href="next">n</a></p><p ${XHTML}>2</p></content>`
          )
        )
      ).toBe('<p><a href="https://t.example/posts/next">n</a></p><p>2</p>')
      const json = JSON.stringify({
        version: 'https://jsonfeed.org/version/1.1',
        title: 'J',
        items: [{ id: '1', url: 'https://j.example/a/1', content_html: '<img src="i.png">' }]
      })
      expect(first(json)).toMatchObject({
        contentHtml: '<img src="https://j.example/a/i.png">',
        thumbnail: 'https://j.example/a/i.png'
      })
    })

    it('leaves a body with no relative address exactly as written', () => {
      const raw =
        '<p>Hi<br/>there &amp; <img src="https://x.example/a.png"/> <a href="#top">top</a></p>'
      expect(body(item(`<description><![CDATA[${raw}]]></description>`))).toBe(raw)
    })
  })
})

describe('parseFeed: thumbnails from media:group and image media:content (R5)', () => {
  const thumbs = (items: string, channel = ''): (string | undefined)[] =>
    parseFeed(rss(items, channel, MEDIA_NS), 'https://t.example/feed.xml')!.items.map(
      (i) => i.thumbnail
    )

  it('reads media:group > media:thumbnail', () => {
    expect(
      thumbs(
        `<item><title>1</title><media:group><media:thumbnail url="https://t.example/g.jpg"/></media:group></item>`
      )
    ).toEqual(['https://t.example/g.jpg'])
  })

  it('reads an image media:content inside a media:group, by medium, type or extension', () => {
    expect(
      thumbs(
        `<item><title>1</title><media:group><media:content medium="image" url="https://t.example/a"/></media:group></item>
         <item><title>2</title><media:group><media:content type="image/png" url="https://t.example/b"/></media:group></item>
         <item><title>3</title><media:group><media:content url="/c.webp?w=1"/></media:group></item>`
      )
    ).toEqual(['https://t.example/a', 'https://t.example/b', 'https://t.example/c.webp?w=1'])
  })

  it('reads a media:content with no medium whose address is an image file', () => {
    expect(
      thumbs(
        `<item><title>1</title><media:content url="https://t.example/d.JPG"/></item>
         <item><title>2</title><media:content url="https://t.example/clip.mp4"/></item>`
      )
    ).toEqual(['https://t.example/d.JPG', undefined])
  })

  it('comes after every existing source and before the channel image', () => {
    const group = `<media:group><media:content medium="image" url="https://t.example/g.jpg"/></media:group>`
    expect(
      thumbs(
        `<item><title>1</title>${group}<media:thumbnail url="https://t.example/direct.jpg"/></item>
         <item><title>2</title>${group}<description>&lt;img src="https://t.example/body.jpg"&gt;</description></item>
         <item><title>3</title><media:content url="https://t.example/plain.jpg"/>${group}</item>
         <item><title>4</title><link>https://vimeo.com/1</link>${group}</item>`,
        '<image><url>https://t.example/channel.jpg</url></image>'
      )
    ).toEqual([
      'https://t.example/direct.jpg',
      'https://t.example/body.jpg',
      'https://t.example/g.jpg',
      'https://t.example/g.jpg'
    ])
  })

  it('takes only http(s) addresses and skips an explicit 1x1 pixel', () => {
    expect(
      thumbs(
        `<item><title>1</title><media:group><media:thumbnail url="data:image/gif;base64,AAAA"/></media:group></item>
         <item><title>2</title><media:group><media:thumbnail url="https://t.example/px.gif" width="1" height="1"/><media:thumbnail url="https://t.example/real.jpg"/></media:group></item>
         <item><title>3</title><media:content url="https://t.example/pixel.gif" width="1"/></item>
         <item><title>4</title><media:content url="https://t.example/pixel.gif"/></item>`
      )
    ).toEqual([undefined, 'https://t.example/real.jpg', undefined, 'https://t.example/pixel.gif'])
  })

  it('does the same in Atom', () => {
    const feed = parseFeed(
      atom(
        `<entry><title>a</title><id>1</id><media:group><media:content medium="image" url="https://t.example/a.jpg"/></media:group></entry>
         <entry><title>b</title><id>2</id><media:content url="https://t.example/b.png"/></entry>`,
        MEDIA_NS
      )
    )!
    expect(feed.items.map((i) => i.thumbnail)).toEqual([
      'https://t.example/a.jpg',
      'https://t.example/b.png'
    ])
  })
})

describe('parseFeed: body images (R5)', () => {
  const thumb = (html: string, base = 'https://t.example/feed.xml'): string | undefined =>
    parseFeed(
      rss(
        `<item><title>1</title><link>https://t.example/post/1</link><description><![CDATA[${html}]]></description></item>`
      ),
      base
    )!.items[0].thumbnail

  it('reads a lazy image when src is missing, empty or a data: placeholder', () => {
    expect(thumb('<img data-src="https://c.example/a.jpg">')).toBe('https://c.example/a.jpg')
    expect(thumb('<img src="" data-lazy-src="https://c.example/b.jpg">')).toBe(
      'https://c.example/b.jpg'
    )
    expect(thumb('<img src="data:image/gif;base64,R0lGOD" data-original="/c.jpg">')).toBe(
      'https://t.example/c.jpg'
    )
  })

  it('prefers a real src over a lazy attribute', () => {
    expect(thumb('<img src="https://c.example/s.jpg" data-src="https://c.example/l.jpg">')).toBe(
      'https://c.example/s.jpg'
    )
  })

  it('reads a srcset-only image, taking the largest candidate', () => {
    expect(thumb('<img srcset="https://c.example/s.jpg 320w, https://c.example/l.jpg 960w">')).toBe(
      'https://c.example/l.jpg'
    )
    expect(thumb('<img srcset="/one.jpg, /two.jpg 2x">')).toBe('https://t.example/two.jpg')
    expect(thumb('<img srcset="/one.jpg">')).toBe('https://t.example/one.jpg')
  })

  it('takes the largest srcset candidate whose address holds commas', () => {
    const cdn = 'https://res.cloudinary.com/x/image/fetch/f_auto,q_80/w_%W/https://f.example/a.png'
    const set = (w: number): string => `${cdn.replace('%W', String(w))} ${w}w`
    expect(thumb(`<img srcset="${set(400)},\n${set(1600)}">`)).toBe(cdn.replace('%W', '1600'))
  })

  it('resolves a protocol-relative address, https by default', () => {
    expect(thumb('<img src="//cdn.example/x.jpg">')).toBe('https://cdn.example/x.jpg')
    expect(thumb('<img src="//cdn.example/x.jpg">', '')).toBe('https://cdn.example/x.jpg')
    expect(thumb('<img data-src="//cdn.example/y.jpg">')).toBe('https://cdn.example/y.jpg')
  })

  it('reads unquoted attributes', () => {
    expect(thumb('<img src=https://c.example/u.jpg alt=x>')).toBe('https://c.example/u.jpg')
    expect(thumb('<img class=a data-src=/u2.jpg>')).toBe('https://t.example/u2.jpg')
  })

  it('skips data: images, empty sources and 1x1 tracking pixels, taking the next image', () => {
    expect(
      thumb(
        '<img src="data:image/png;base64,AAAA"><img src=""><img src="https://c.example/p.gif" width="1" height="1"><img src="https://c.example/p2.gif" height=1><img src="https://c.example/ok.jpg">'
      )
    ).toBe('https://c.example/ok.jpg')
    expect(thumb('<img src="data:image/png;base64,AAAA">')).toBeUndefined()
  })

  it('does not rewrite lazy attributes in the body', () => {
    const feed = parseFeed(
      rss(
        `<item><title>1</title><description><![CDATA[<img data-src="/l.jpg">]]></description></item>`
      ),
      'https://t.example/feed.xml'
    )!
    expect(feed.items[0].contentHtml).toBe('<img data-src="/l.jpg">')
  })
})

describe('parseFeed: JSON Feed robustness (R5)', () => {
  const item = { id: '1', url: 'https://j.example/1', title: 'One', content_html: '<p>x</p>' }
  const parse = (value: unknown) => parseFeed(JSON.stringify(value), 'https://j.example/feed.json')

  it('parses with a missing, numeric or non-URL version', () => {
    for (const version of [undefined, 1.1, '1.1', 'https://example.org/v/1', 'one', null]) {
      const feed = parse({ version, title: 'J', items: [item] })
      expect(feed?.format).toBe('json')
      expect(feed?.items).toHaveLength(1)
    }
  })

  it('parses a feed with only items that carry an id, url or content', () => {
    expect(parse({ items: [item] })?.items).toHaveLength(1)
  })

  it('does not take unrelated JSON for a feed', () => {
    expect(parse({ items: [] })).toBeNull()
    expect(parse({ version: '1.0.0', name: 'pkg', dependencies: {} })).toBeNull()
    expect(parse({ version: 'https://jsonfeed.org/version/1' })).toBeNull()
    expect(parse({ type: 'FeatureCollection', features: [] })).toBeNull()
    expect(parse({ type: 'rich', html: '<b>x</b>', version: '1.0' })).toBeNull()
    expect(parse([item])).toBeNull()
    expect(parse(null)).toBeNull()
    expect(parse({ items: [null, 5, 'x'] })).toBeNull()
  })

  it('keeps an empty feed that declares a jsonfeed.org version', () => {
    expect(
      parse({ version: 'https://jsonfeed.org/version/1.1', title: 'Empty', items: [] })
    ).toMatchObject({ title: 'Empty', items: [] })
  })

  it('does not take a plain JSON API answer with a title and items for a feed', () => {
    expect(parse({ title: 'Search results', items: [] })).toBeNull()
    expect(parse({ title: 'Search results', items: [{ kind: 'book', rank: 3 }] })).toBeNull()
  })

  it('skips a null or non-object entry in items', () => {
    const feed = parse({ title: 'J', items: [null, item, 7, 'x', [], { ...item, id: '2' }] })!
    expect(feed.items.map((i) => i.title)).toEqual(['One', 'One'])
  })

  it('ignores non-string fields for that field only', () => {
    const feed = parse({
      title: 5,
      home_page_url: {},
      items: [
        {
          id: '1',
          url: {},
          external_url: 'https://j.example/ext',
          title: null,
          content_html: 5,
          content_text: 'plain text',
          summary: ['x'],
          image: 3,
          banner_image: {},
          date_published: 4
        }
      ]
    })!
    expect(feed.title).toBe('')
    expect(feed.siteUrl).toBe('')
    expect(feed.items[0]).toMatchObject({
      url: 'https://j.example/ext',
      contentHtml: expect.stringContaining('plain text'),
      thumbnail: undefined
    })
  })

  it('ignores authors of the wrong shape and attachments without a url', () => {
    const feed = parse({
      title: 'J',
      authors: 'Ana',
      author: 5,
      items: [
        {
          ...item,
          authors: [null, 'x', { name: 4 }, { name: 'Bo' }],
          attachments: [
            null,
            {},
            { url: 7 },
            { url: 'https://j.example/a.mp3', mime_type: 'audio/mpeg' }
          ]
        },
        { ...item, id: '2', authors: {}, author: [], attachments: 'nope' }
      ]
    })!
    expect(feed.items[0].author).toBe('Bo')
    expect(feed.items[0].media).toMatchObject({ kind: 'audio', src: 'https://j.example/a.mp3' })
    expect(feed.items[1].author).toBeUndefined()
    expect(feed.items[1].media).toBeUndefined()
  })

  it('ignores unknown extra fields and never throws', () => {
    expect(
      parse({ ...{ title: 'J' }, _x: { deep: 1 }, items: [{ ...item, _ext: [1, 2] }] })
    ).not.toBeNull()
    expect(() =>
      parseFeed('{"items":[{"attachments":[{"url":"x","duration_in_seconds":"9"}]}]', '')
    ).not.toThrow()
    expect(() =>
      parse({
        title: 'J',
        items: [{ id: {}, attachments: [{ url: 'u', duration_in_seconds: 'z' }] }]
      })
    ).not.toThrow()
  })
})
