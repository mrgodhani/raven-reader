// Characterisation ("golden") test for SPEC-discovery-coverage R9: pins what parseFeed
// returns today for small, well-formed feeds of every format, so parser changes can't
// quietly alter how a clean feed reads. Update a snapshot only for an intended change.
import { describe, expect, it } from 'vitest'
import { parseFeed } from './feedparse'

const BASE = 'https://example.test/feed'

const RSS_2 = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Golden RSS 2.0</title>
    <link>https://example.test/</link>
    <description>A tiny feed</description>
    <item>
      <title>First post</title>
      <link>https://example.test/first</link>
      <guid isPermaLink="false">rss2-1</guid>
      <pubDate>Mon, 02 Mar 2026 10:00:00 GMT</pubDate>
      <dc:creator>Ada</dc:creator>
      <description>Short first summary.</description>
      <content:encoded><![CDATA[<p>Full <b>first</b> body.</p>]]></content:encoded>
    </item>
    <item>
      <title>Second post</title>
      <link>https://example.test/second</link>
      <guid>https://example.test/second</guid>
      <pubDate>Tue, 03 Mar 2026 11:30:00 GMT</pubDate>
      <description>&lt;p&gt;Second body.&lt;/p&gt;</description>
    </item>
  </channel>
</rss>`

const RSS_PODCAST = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Golden Podcast</title>
    <link>https://podcast.example.test/</link>
    <description>A tiny show</description>
    <itunes:author>Host</itunes:author>
    <item>
      <title>Episode 2</title>
      <link>https://podcast.example.test/ep2</link>
      <guid>ep-2</guid>
      <pubDate>Wed, 04 Mar 2026 08:00:00 GMT</pubDate>
      <description>Notes for episode two.</description>
      <enclosure url="https://cdn.example.test/ep2.mp3" length="123456" type="audio/mpeg"/>
      <itunes:duration>00:42:10</itunes:duration>
      <itunes:author>Host</itunes:author>
    </item>
    <item>
      <title>Episode 1</title>
      <link>https://podcast.example.test/ep1</link>
      <guid>ep-1</guid>
      <pubDate>Wed, 25 Feb 2026 08:00:00 GMT</pubDate>
      <description>Notes for episode one.</description>
      <enclosure url="https://cdn.example.test/ep1.mp3" length="654321" type="audio/mpeg"/>
      <itunes:duration>1800</itunes:duration>
    </item>
  </channel>
</rss>`

const RSS_1 = `<?xml version="1.0" encoding="UTF-8"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/"
  xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel rdf:about="https://rdf.example.test/">
    <title>Golden RSS 1.0</title>
    <link>https://rdf.example.test/</link>
    <description>An RDF feed</description>
  </channel>
  <item rdf:about="https://rdf.example.test/one">
    <title>RDF one</title>
    <link>https://rdf.example.test/one</link>
    <description>RDF one summary.</description>
    <dc:date>2026-03-01T09:00:00Z</dc:date>
    <dc:creator>Grace</dc:creator>
    <content:encoded><![CDATA[<p>RDF one body.</p>]]></content:encoded>
  </item>
  <item rdf:about="https://rdf.example.test/two">
    <title>RDF two</title>
    <link>https://rdf.example.test/two</link>
    <description>RDF two summary.</description>
    <dc:date>2026-03-02T09:00:00+01:00</dc:date>
  </item>
</rdf:RDF>`

const RSS_091 = `<?xml version="1.0"?>
<rss version="0.91">
  <channel>
    <title>Golden RSS 0.91</title>
    <link>https://old.example.test/</link>
    <description>An old feed</description>
    <language>en-us</language>
    <item>
      <title>Old one</title>
      <link>https://old.example.test/one</link>
      <description>Old one body.</description>
      <pubDate>Fri, 06 Mar 2026 12:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Old two</title>
      <link>https://old.example.test/two</link>
      <description>Old two body.</description>
      <pubDate>Sat, 07 Mar 2026 12:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`

const ATOM_1 = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Golden Atom 1.0</title>
  <link rel="self" href="https://atom.example.test/feed.xml"/>
  <link rel="alternate" type="text/html" href="https://atom.example.test/"/>
  <updated>2026-03-05T10:00:00Z</updated>
  <id>urn:uuid:atom-1</id>
  <entry>
    <title>Atom one</title>
    <link rel="alternate" type="text/html" href="https://atom.example.test/one"/>
    <id>urn:uuid:atom-1-1</id>
    <published>2026-03-04T10:00:00Z</published>
    <updated>2026-03-04T12:00:00Z</updated>
    <author><name>Linus</name></author>
    <summary>Atom one summary.</summary>
    <content type="html">&lt;p&gt;Atom one body.&lt;/p&gt;</content>
  </entry>
  <entry>
    <title type="html">Atom &amp;lt;two&amp;gt;</title>
    <link href="https://atom.example.test/two"/>
    <id>urn:uuid:atom-1-2</id>
    <updated>2026-03-05T10:00:00Z</updated>
    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Atom two body.</p></div></content>
  </entry>
</feed>`

const ATOM_03 = `<?xml version="1.0" encoding="utf-8"?>
<feed version="0.3" xmlns="http://purl.org/atom/ns#">
  <title>Golden Atom 0.3</title>
  <link rel="alternate" type="text/html" href="https://atom03.example.test/"/>
  <modified>2026-03-05T10:00:00Z</modified>
  <entry>
    <title>Old atom one</title>
    <link rel="alternate" type="text/html" href="https://atom03.example.test/one"/>
    <id>tag:atom03.example.test,2026:1</id>
    <issued>2026-03-01T10:00:00Z</issued>
    <modified>2026-03-01T11:00:00Z</modified>
    <summary>Old atom one summary.</summary>
    <content type="text/html" mode="escaped">&lt;p&gt;Old atom one body.&lt;/p&gt;</content>
  </entry>
  <entry>
    <title>Old atom two</title>
    <link rel="alternate" type="text/html" href="https://atom03.example.test/two"/>
    <id>tag:atom03.example.test,2026:2</id>
    <issued>2026-03-02T10:00:00Z</issued>
    <summary>Old atom two summary.</summary>
  </entry>
</feed>`

const JSON_10 = JSON.stringify({
  version: 'https://jsonfeed.org/version/1',
  title: 'Golden JSON Feed 1.0',
  home_page_url: 'https://json.example.test/',
  feed_url: 'https://json.example.test/feed.json',
  items: [
    {
      id: 'j1',
      url: 'https://json.example.test/one',
      title: 'JSON one',
      content_html: '<p>JSON one body.</p>',
      summary: 'JSON one summary.',
      date_published: '2026-03-01T08:00:00Z',
      author: { name: 'Margaret' }
    },
    {
      id: 'j2',
      url: 'https://json.example.test/two',
      title: 'JSON two',
      content_text: 'JSON two plain body.',
      date_published: '2026-03-02T08:00:00+02:00'
    }
  ]
})

const JSON_11 = JSON.stringify({
  version: 'https://jsonfeed.org/version/1.1',
  title: 'Golden JSON Feed 1.1',
  home_page_url: 'https://json11.example.test/',
  language: 'en',
  authors: [{ name: 'Barbara' }],
  items: [
    {
      id: 'k1',
      url: 'https://json11.example.test/one',
      title: 'JSON 1.1 one',
      content_html: '<p>JSON 1.1 one body.</p>',
      date_published: '2026-03-03T08:00:00Z',
      authors: [{ name: 'Barbara' }],
      image: 'https://json11.example.test/one.jpg'
    },
    {
      id: 'k2',
      url: 'https://json11.example.test/two',
      title: 'JSON 1.1 two',
      content_text: 'JSON 1.1 two plain body.',
      date_published: '2026-03-04T08:00:00Z'
    }
  ]
})

const YOUTUBE_ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <link rel="self" href="http://www.youtube.com/feeds/videos.xml?channel_id=UCgolden"/>
  <id>yt:channel:UCgolden</id>
  <yt:channelId>UCgolden</yt:channelId>
  <title>Golden Channel</title>
  <link rel="alternate" href="https://www.youtube.com/channel/UCgolden"/>
  <author><name>Golden Channel</name><uri>https://www.youtube.com/channel/UCgolden</uri></author>
  <published>2020-01-01T00:00:00+00:00</published>
  <entry>
    <id>yt:video:vid00000001</id>
    <yt:videoId>vid00000001</yt:videoId>
    <yt:channelId>UCgolden</yt:channelId>
    <title>Golden video one</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vid00000001"/>
    <author><name>Golden Channel</name><uri>https://www.youtube.com/channel/UCgolden</uri></author>
    <published>2026-03-01T15:00:00+00:00</published>
    <updated>2026-03-01T16:00:00+00:00</updated>
    <media:group>
      <media:title>Golden video one</media:title>
      <media:content url="https://www.youtube.com/v/vid00000001?version=3" type="application/x-shockwave-flash" width="640" height="390"/>
      <media:thumbnail url="https://i2.ytimg.com/vi/vid00000001/hqdefault.jpg" width="480" height="360"/>
      <media:description>Description of video one.</media:description>
    </media:group>
  </entry>
  <entry>
    <id>yt:video:vid00000002</id>
    <yt:videoId>vid00000002</yt:videoId>
    <yt:channelId>UCgolden</yt:channelId>
    <title>Golden video two</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vid00000002"/>
    <published>2026-03-02T15:00:00+00:00</published>
    <updated>2026-03-02T16:00:00+00:00</updated>
    <media:group>
      <media:title>Golden video two</media:title>
      <media:thumbnail url="https://i2.ytimg.com/vi/vid00000002/hqdefault.jpg" width="480" height="360"/>
      <media:description>Description of video two.</media:description>
    </media:group>
  </entry>
</feed>`

const VIMEO_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Golden Vimeo Videos</title>
    <link>https://vimeo.com/goldenuser/videos</link>
    <description>Videos from Golden</description>
    <item>
      <title>Golden film one</title>
      <link>https://vimeo.com/100000001</link>
      <guid>https://vimeo.com/100000001</guid>
      <pubDate>Sun, 08 Mar 2026 09:00:00 +0000</pubDate>
      <dc:creator>Golden</dc:creator>
      <description>&lt;p&gt;Film one description.&lt;/p&gt;</description>
      <media:thumbnail url="https://i.vimeocdn.com/video/100000001_640.jpg"/>
      <media:content url="https://player.vimeo.com/video/100000001" type="text/html" medium="video"/>
    </item>
    <item>
      <title>Golden film two</title>
      <link>https://vimeo.com/100000002</link>
      <guid>https://vimeo.com/100000002</guid>
      <pubDate>Mon, 09 Mar 2026 09:00:00 +0000</pubDate>
      <description>&lt;p&gt;Film two description.&lt;/p&gt;</description>
      <media:thumbnail url="https://i.vimeocdn.com/video/100000002_640.jpg"/>
    </item>
  </channel>
</rss>`

const FIXTURES: Array<[string, string]> = [
  ['RSS 2.0', RSS_2],
  ['RSS 2.0 podcast', RSS_PODCAST],
  ['RSS 1.0 (RDF)', RSS_1],
  ['RSS 0.91', RSS_091],
  ['Atom 1.0', ATOM_1],
  ['Atom 0.3', ATOM_03],
  ['JSON Feed 1.0', JSON_10],
  ['JSON Feed 1.1', JSON_11],
  ['YouTube Atom', YOUTUBE_ATOM],
  ['Vimeo RSS', VIMEO_RSS]
]

describe('parseFeed golden output', () => {
  it('has ten fixtures of two items each', () => {
    expect(FIXTURES).toHaveLength(10)
    for (const [, raw] of FIXTURES) expect(parseFeed(raw, BASE)!.items).toHaveLength(2)
  })

  it('reads RSS 2.0', () => {
    expect(parseFeed(RSS_2, BASE)).toMatchInlineSnapshot(`
      {
        "format": "rss",
        "items": [
          {
            "author": "Ada",
            "contentHtml": "<p>Full <b>first</b> body.</p>",
            "guid": "rss2-1",
            "media": undefined,
            "publishedAt": "2026-03-02T10:00:00.000Z",
            "summary": "Short first summary.",
            "thumbnail": undefined,
            "title": "First post",
            "url": "https://example.test/first",
          },
          {
            "author": undefined,
            "contentHtml": "<p>Second body.</p>",
            "guid": "https://example.test/second",
            "media": undefined,
            "publishedAt": "2026-03-03T11:30:00.000Z",
            "summary": "Second body.",
            "thumbnail": undefined,
            "title": "Second post",
            "url": "https://example.test/second",
          },
        ],
        "kind": "article",
        "siteUrl": "https://example.test/",
        "title": "Golden RSS 2.0",
      }
    `)
  })
  it('reads an RSS 2.0 podcast', () => {
    expect(parseFeed(RSS_PODCAST, BASE)).toMatchInlineSnapshot(`
      {
        "format": "rss",
        "items": [
          {
            "author": "Host",
            "contentHtml": "Notes for episode two.",
            "guid": "ep-2",
            "media": {
              "durationSec": 2530,
              "kind": "audio",
              "src": "https://cdn.example.test/ep2.mp3",
              "type": "audio/mpeg",
            },
            "publishedAt": "2026-03-04T08:00:00.000Z",
            "summary": "Notes for episode two.",
            "thumbnail": undefined,
            "title": "Episode 2",
            "url": "https://podcast.example.test/ep2",
          },
          {
            "author": "Host",
            "contentHtml": "Notes for episode one.",
            "guid": "ep-1",
            "media": {
              "durationSec": 1800,
              "kind": "audio",
              "src": "https://cdn.example.test/ep1.mp3",
              "type": "audio/mpeg",
            },
            "publishedAt": "2026-02-25T08:00:00.000Z",
            "summary": "Notes for episode one.",
            "thumbnail": undefined,
            "title": "Episode 1",
            "url": "https://podcast.example.test/ep1",
          },
        ],
        "kind": "podcast",
        "siteUrl": "https://podcast.example.test/",
        "title": "Golden Podcast",
      }
    `)
  })
  it('reads RSS 1.0 (RDF)', () => {
    expect(parseFeed(RSS_1, BASE)).toMatchInlineSnapshot(`
      {
        "format": "rss",
        "items": [
          {
            "author": "Grace",
            "contentHtml": "<p>RDF one body.</p>",
            "guid": "https://rdf.example.test/one",
            "media": undefined,
            "publishedAt": "2026-03-01T09:00:00.000Z",
            "summary": "RDF one summary.",
            "thumbnail": undefined,
            "title": "RDF one",
            "url": "https://rdf.example.test/one",
          },
          {
            "author": undefined,
            "contentHtml": "RDF two summary.",
            "guid": "https://rdf.example.test/two",
            "media": undefined,
            "publishedAt": "2026-03-02T08:00:00.000Z",
            "summary": "RDF two summary.",
            "thumbnail": undefined,
            "title": "RDF two",
            "url": "https://rdf.example.test/two",
          },
        ],
        "kind": "article",
        "siteUrl": "https://rdf.example.test/",
        "title": "Golden RSS 1.0",
      }
    `)
  })
  it('reads RSS 0.91', () => {
    expect(parseFeed(RSS_091, BASE)).toMatchInlineSnapshot(`
      {
        "format": "rss",
        "items": [
          {
            "author": undefined,
            "contentHtml": "Old one body.",
            "guid": "https://old.example.test/one",
            "media": undefined,
            "publishedAt": "2026-03-06T12:00:00.000Z",
            "summary": "Old one body.",
            "thumbnail": undefined,
            "title": "Old one",
            "url": "https://old.example.test/one",
          },
          {
            "author": undefined,
            "contentHtml": "Old two body.",
            "guid": "https://old.example.test/two",
            "media": undefined,
            "publishedAt": "2026-03-07T12:00:00.000Z",
            "summary": "Old two body.",
            "thumbnail": undefined,
            "title": "Old two",
            "url": "https://old.example.test/two",
          },
        ],
        "kind": "article",
        "siteUrl": "https://old.example.test/",
        "title": "Golden RSS 0.91",
      }
    `)
  })
  it('reads Atom 1.0', () => {
    expect(parseFeed(ATOM_1, BASE)).toMatchInlineSnapshot(`
      {
        "format": "atom",
        "items": [
          {
            "author": "Linus",
            "contentHtml": "<p>Atom one body.</p>",
            "guid": "urn:uuid:atom-1-1",
            "media": undefined,
            "publishedAt": "2026-03-04T10:00:00.000Z",
            "summary": "Atom one summary.",
            "thumbnail": "",
            "title": "Atom one",
            "url": "https://atom.example.test/one",
          },
          {
            "author": undefined,
            "contentHtml": "<p xmlns="http://www.w3.org/1999/xhtml">Atom two body.</p>",
            "guid": "urn:uuid:atom-1-2",
            "media": undefined,
            "publishedAt": "2026-03-05T10:00:00.000Z",
            "summary": "Atom two body.",
            "thumbnail": "",
            "title": "Atom <two>",
            "url": "https://atom.example.test/two",
          },
        ],
        "kind": "article",
        "siteUrl": "https://atom.example.test/",
        "title": "Golden Atom 1.0",
      }
    `)
  })
  it('reads Atom 0.3', () => {
    expect(parseFeed(ATOM_03, BASE)).toMatchInlineSnapshot(`
      {
        "format": "atom",
        "items": [
          {
            "author": undefined,
            "contentHtml": "<p>Old atom one body.</p>",
            "guid": "tag:atom03.example.test,2026:1",
            "media": undefined,
            "publishedAt": "2026-03-01T10:00:00.000Z",
            "summary": "Old atom one summary.",
            "thumbnail": "",
            "title": "Old atom one",
            "url": "https://atom03.example.test/one",
          },
          {
            "author": undefined,
            "contentHtml": "<p>Old atom two summary.</p>",
            "guid": "tag:atom03.example.test,2026:2",
            "media": undefined,
            "publishedAt": "2026-03-02T10:00:00.000Z",
            "summary": "Old atom two summary.",
            "thumbnail": "",
            "title": "Old atom two",
            "url": "https://atom03.example.test/two",
          },
        ],
        "kind": "article",
        "siteUrl": "https://atom03.example.test/",
        "title": "Golden Atom 0.3",
      }
    `)
  })
  it('reads JSON Feed 1.0', () => {
    expect(parseFeed(JSON_10, BASE)).toMatchInlineSnapshot(`
      {
        "format": "json",
        "items": [
          {
            "author": "Margaret",
            "contentHtml": "<p>JSON one body.</p>",
            "guid": "j1",
            "media": undefined,
            "publishedAt": "2026-03-01T08:00:00.000Z",
            "summary": "JSON one summary.",
            "thumbnail": undefined,
            "title": "JSON one",
            "url": "https://json.example.test/one",
          },
          {
            "author": undefined,
            "contentHtml": "<p>JSON two plain body.</p>",
            "guid": "j2",
            "media": undefined,
            "publishedAt": "2026-03-02T06:00:00.000Z",
            "summary": "JSON two plain body.",
            "thumbnail": undefined,
            "title": "JSON two",
            "url": "https://json.example.test/two",
          },
        ],
        "kind": "article",
        "siteUrl": "https://json.example.test/",
        "title": "Golden JSON Feed 1.0",
      }
    `)
  })
  it('reads JSON Feed 1.1', () => {
    expect(parseFeed(JSON_11, BASE)).toMatchInlineSnapshot(`
      {
        "format": "json",
        "items": [
          {
            "author": "Barbara",
            "contentHtml": "<p>JSON 1.1 one body.</p>",
            "guid": "k1",
            "media": undefined,
            "publishedAt": "2026-03-03T08:00:00.000Z",
            "summary": "JSON 1.1 one body.",
            "thumbnail": "https://json11.example.test/one.jpg",
            "title": "JSON 1.1 one",
            "url": "https://json11.example.test/one",
          },
          {
            "author": "Barbara",
            "contentHtml": "<p>JSON 1.1 two plain body.</p>",
            "guid": "k2",
            "media": undefined,
            "publishedAt": "2026-03-04T08:00:00.000Z",
            "summary": "JSON 1.1 two plain body.",
            "thumbnail": undefined,
            "title": "JSON 1.1 two",
            "url": "https://json11.example.test/two",
          },
        ],
        "kind": "article",
        "siteUrl": "https://json11.example.test/",
        "title": "Golden JSON Feed 1.1",
      }
    `)
  })
  it('reads a YouTube Atom feed', () => {
    expect(parseFeed(YOUTUBE_ATOM, BASE)).toMatchInlineSnapshot(`
      {
        "format": "atom",
        "items": [
          {
            "author": "Golden Channel",
            "contentHtml": "<p>Description of video one.</p>",
            "guid": "yt:video:vid00000001",
            "media": {
              "durationSec": 0,
              "kind": "video",
              "provider": "youtube",
              "videoId": "vid00000001",
            },
            "publishedAt": "2026-03-01T15:00:00.000Z",
            "summary": "Description of video one.",
            "thumbnail": "https://i2.ytimg.com/vi/vid00000001/hqdefault.jpg",
            "title": "Golden video one",
            "url": "https://www.youtube.com/watch?v=vid00000001",
          },
          {
            "author": "Golden Channel",
            "contentHtml": "<p>Description of video two.</p>",
            "guid": "yt:video:vid00000002",
            "media": {
              "durationSec": 0,
              "kind": "video",
              "provider": "youtube",
              "videoId": "vid00000002",
            },
            "publishedAt": "2026-03-02T15:00:00.000Z",
            "summary": "Description of video two.",
            "thumbnail": "https://i2.ytimg.com/vi/vid00000002/hqdefault.jpg",
            "title": "Golden video two",
            "url": "https://www.youtube.com/watch?v=vid00000002",
          },
        ],
        "kind": "video",
        "siteUrl": "https://www.youtube.com/channel/UCgolden",
        "title": "Golden Channel",
      }
    `)
  })
  it('reads a Vimeo RSS feed', () => {
    expect(parseFeed(VIMEO_RSS, BASE)).toMatchInlineSnapshot(`
      {
        "format": "rss",
        "items": [
          {
            "author": "Golden",
            "contentHtml": "<p>Film one description.</p>",
            "guid": "https://vimeo.com/100000001",
            "media": {
              "durationSec": 0,
              "kind": "video",
              "provider": "file",
              "src": "https://player.vimeo.com/video/100000001",
              "type": "video/*",
            },
            "publishedAt": "2026-03-08T09:00:00.000Z",
            "summary": "Film one description.",
            "thumbnail": "https://i.vimeocdn.com/video/100000001_640.jpg",
            "title": "Golden film one",
            "url": "https://vimeo.com/100000001",
          },
          {
            "author": undefined,
            "contentHtml": "<p>Film two description.</p>",
            "guid": "https://vimeo.com/100000002",
            "media": {
              "durationSec": 0,
              "kind": "video",
              "provider": "vimeo",
              "videoId": "100000002",
            },
            "publishedAt": "2026-03-09T09:00:00.000Z",
            "summary": "Film two description.",
            "thumbnail": "https://i.vimeocdn.com/video/100000002_640.jpg",
            "title": "Golden film two",
            "url": "https://vimeo.com/100000002",
          },
        ],
        "kind": "video",
        "siteUrl": "https://vimeo.com/goldenuser/videos",
        "title": "Golden Vimeo Videos",
      }
    `)
  })
})
