// Feed documents used by the parser and discovery tests.

export const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">
<channel>
  <title>Example News</title>
  <link>https://news.example/</link>
  <item>
    <title>First story</title>
    <link>https://news.example/1</link>
    <guid>n-1</guid>
    <pubDate>Sat, 28 Nov 2026 09:00:00 GMT</pubDate>
    <dc:creator>Ana Ruiz</dc:creator>
    <description>&lt;p&gt;Short &lt;b&gt;summary&lt;/b&gt; here.&lt;/p&gt;</description>
    <content:encoded><![CDATA[<p>Full body text <img src="https://news.example/a.jpg"></p>]]></content:encoded>
  </item>
  <item>
    <title>Second story</title>
    <link>https://news.example/2</link>
    <pubDate>Fri, 27 Nov 2026 09:00:00 GMT</pubDate>
    <description>Plain text summary</description>
    <media:thumbnail url="https://news.example/b.jpg"/>
  </item>
</channel>
</rss>`

export const PODCAST = `<?xml version="1.0"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel>
  <title>Signal Hour</title>
  <link>https://pod.example/</link>
  <itunes:image href="https://pod.example/cover.jpg"/>
  <item>
    <title>Ep. 9</title>
    <guid>ep-9</guid>
    <pubDate>Thu, 26 Nov 2026 06:00:00 GMT</pubDate>
    <description>Show notes</description>
    <enclosure url="https://pod.example/ep9.mp3" type="audio/mpeg" length="123"/>
    <itunes:duration>48:12</itunes:duration>
  </item>
</channel>
</rss>`

export const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Blog</title>
  <link rel="alternate" href="https://blog.example/"/>
  <link rel="self" href="https://blog.example/atom.xml"/>
  <entry>
    <title>Hello Atom</title>
    <link rel="alternate" href="https://blog.example/hello"/>
    <id>tag:blog.example,2026:1</id>
    <published>2026-11-27T10:00:00Z</published>
    <updated>2026-11-27T11:00:00Z</updated>
    <author><name>Kim Lee</name></author>
    <summary>The summary</summary>
    <content type="html">&lt;p&gt;Atom body&lt;/p&gt;</content>
  </entry>
</feed>`

export const YOUTUBE = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <title>Blender</title>
  <link rel="alternate" href="https://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg"/>
  <entry>
    <id>yt:video:aqz-KE-bpKQ</id>
    <yt:videoId>aqz-KE-bpKQ</yt:videoId>
    <title>Big Buck Bunny</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=aqz-KE-bpKQ"/>
    <published>2014-11-10T14:05:55+00:00</published>
    <media:group>
      <media:title>Big Buck Bunny</media:title>
      <media:thumbnail url="https://i1.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg" width="480" height="360"/>
      <media:description>An open movie.</media:description>
    </media:group>
  </entry>
</feed>`

export const JSONFEED = JSON.stringify({
  version: 'https://jsonfeed.org/version/1.1',
  title: 'JSON Site',
  home_page_url: 'https://json.example/',
  items: [
    {
      id: 'j-1',
      url: 'https://json.example/1',
      title: 'From JSON',
      content_html: '<p>Hi from JSON</p>',
      date_published: '2026-11-26T10:00:00Z',
      image: 'https://json.example/i.jpg',
      authors: [{ name: 'Jo' }]
    }
  ]
})

// Vimeo's RSS shape (checked 2026-12-13, SPEC-vimeo-video.md): no enclosure, a url-less
// media:content carrying the media:player address, its duration and a nested thumbnail.
// Titles and text are made up.
export const vimeoChannelRss = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Vimeo / Vimeo Staff Picks</title>
  <link>https://vimeo.com/channels/staffpicks/videos</link>
  <description>Hand-picked videos.</description>
  <image>
    <url>https://i.vimeocdn.com/channel/staffpicks-cover_600</url>
    <title>Vimeo / Vimeo Staff Picks</title>
    <link>https://vimeo.com/channels/staffpicks/videos</link>
  </image>
  <language>en-US</language>
  <generator>Vimeo</generator>
  <atom:link href="https://vimeo.com/channels/staffpicks/videos/rss" rel="self" type="application/rss+xml"/>
  <item>
    <title>River Light</title>
    <pubDate>Sat, 12 Dec 2026 09:34:15 -0500</pubDate>
    <link>https://vimeo.com/channels/staffpicks/1252153244</link>
    <description>A short film about a town on the edge of a river.</description>
    <guid isPermaLink="false">tag:vimeo,2026-12-12:clip1252153244</guid>
    <media:content medium="video" duration="959">
      <media:player url="https://player.vimeo.com/video/1252153244?h=7982cbb2f6"/>
      <media:credit role="author" scheme="urn:ebu">Sam Example</media:credit>
      <media:thumbnail height="540" width="960" url="https://i.vimeocdn.com/video/1001-river-d_960?region=us"/>
      <media:title>River Light</media:title>
    </media:content>
  </item>
  <item>
    <title>Paper Birds</title>
    <pubDate>Fri, 11 Dec 2026 12:00:00 -0500</pubDate>
    <link>https://vimeo.com/channels/staffpicks/1251990001</link>
    <description>An animated short made from folded paper.</description>
    <guid isPermaLink="false">tag:vimeo,2026-12-11:clip1251990001</guid>
    <media:content medium="video" duration="312">
      <media:player url="https://player.vimeo.com/video/1251990001?h=0a1b2c3d4e"/>
      <media:credit role="author" scheme="urn:ebu">Lee Sample</media:credit>
      <media:thumbnail height="540" width="960" url="https://i.vimeocdn.com/video/1002-birds-d_960?region=us"/>
      <media:title>Paper Birds</media:title>
    </media:content>
  </item>
</channel>
</rss>`

/** A user's feed (the vimeo.com/newyorktimes shape): items link the bare `/<id>` page. */
export const vimeoUserRss = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Vimeo / The New York Times’s videos</title>
  <link>https://vimeo.com/newyorktimes/videos</link>
  <description>Videos uploaded by The New York Times on Vimeo.</description>
  <language>en-US</language>
  <generator>Vimeo</generator>
  <atom:link href="https://vimeo.com/newyorktimes/videos/rss" rel="self" type="application/rss+xml"/>
  <item>
    <title>Morning Market</title>
    <pubDate>Thu, 10 Dec 2026 08:00:00 -0500</pubDate>
    <link>https://vimeo.com/1251800528</link>
    <description>Stall holders set up before dawn.</description>
    <guid isPermaLink="false">tag:vimeo,2026-12-10:clip1251800528</guid>
    <media:content medium="video" duration="184">
      <media:player url="https://player.vimeo.com/video/1251800528?h=ebcf5e196a"/>
      <media:credit role="author" scheme="urn:ebu">The New York Times</media:credit>
      <media:thumbnail height="540" width="960" url="https://i.vimeocdn.com/video/2001-market-d_960?region=us"/>
      <media:title>Morning Market</media:title>
    </media:content>
  </item>
  <item>
    <title>Night Ferry</title>
    <pubDate>Wed, 09 Dec 2026 20:15:00 -0500</pubDate>
    <link>https://vimeo.com/1251700042</link>
    <description>The last crossing of the day.</description>
    <guid isPermaLink="false">tag:vimeo,2026-12-09:clip1251700042</guid>
    <media:content medium="video" duration="95">
      <media:player url="https://player.vimeo.com/video/1251700042?h=5f6e7d8c9b"/>
      <media:credit role="author" scheme="urn:ebu">The New York Times</media:credit>
      <media:thumbnail height="540" width="960" url="https://i.vimeocdn.com/video/2002-ferry-d_960?region=us"/>
      <media:title>Night Ferry</media:title>
    </media:content>
  </item>
</channel>
</rss>`
