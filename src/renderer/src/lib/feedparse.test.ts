import { describe, expect, it } from 'vitest'
import { parseFeed } from './feedparse'
import { ATOM, JSONFEED, PODCAST, RSS, YOUTUBE } from './__fixtures__/feeds'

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
