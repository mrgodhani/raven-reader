import { describe, expect, it, vi } from 'vitest'
import type { FetchOptions, FetchResult } from '@shared/types'
import { discoverFeeds } from './discovery'
import { ATOM, PODCAST, RSS, YOUTUBE, vimeoChannelRss, vimeoUserRss } from './__fixtures__/feeds'

const VOX_HTML = `<!doctype html><html><head>
<title>Vox - Understand the News</title>
<meta property="og:site_name" content="Vox">
<link rel="icon" href="/favicon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="alternate" type="application/rss+xml" title="Vox - All" href="/rss/index.xml">
<link rel="alternate" type="application/atom+xml" title="Vox - Politics" href="https://site.example/rss/politics/index.xml">
<link rel="alternate" type="application/rss+xml" title="Broken" href="/broken.xml">
<link rel="alternate" type="application/rss+xml" title="Vox - All again" href="/rss/index.xml">
</head><body></body></html>`

function respond(
  body: string,
  contentType = 'text/html',
  url?: string
): (u: string) => FetchResult {
  return (u) => ({ ok: true, status: 200, url: url ?? u, contentType, body })
}

function fetcher(routes: Record<string, string | ((u: string) => FetchResult)>) {
  return vi.fn(async (url: string): Promise<FetchResult> => {
    const route = routes[url]
    if (!route) return { ok: false, status: 404, url, contentType: '', body: '' }
    return typeof route === 'string' ? respond(route, 'application/xml')(url) : route(url)
  })
}

describe('discoverFeeds', () => {
  it('rejects input that is not a web address', async () => {
    expect(await discoverFeeds('not a url', fetcher({}))).toEqual({
      ok: false,
      error: 'invalid-url'
    })
  })

  it('finds, checks and de-duplicates the feeds a site advertises, in page order', async () => {
    const fetchText = fetcher({
      'https://site.example/': respond(VOX_HTML),
      'https://site.example/rss/index.xml': RSS,
      'https://site.example/rss/politics/index.xml': ATOM,
      'https://site.example/broken.xml': respond('<html>Not a feed</html>')
    })
    const result = await discoverFeeds('site.example', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.site).toEqual({
      url: 'https://site.example/',
      title: 'Vox',
      iconUrl: 'https://site.example/apple-touch-icon.png'
    })
    expect(result.feeds.map((f) => [f.url, f.title, f.format, f.itemCount])).toEqual([
      ['https://site.example/rss/index.xml', 'Example News', 'rss', 2],
      ['https://site.example/rss/politics/index.xml', 'Atom Blog', 'atom', 1]
    ])
    expect(result.feeds[0].lastUpdated).toBe('2026-11-28T09:00:00.000Z')
  })

  it('accepts a feed address directly', async () => {
    const fetchText = fetcher({ 'https://news.example/feed': RSS })
    const result = await discoverFeeds('https://news.example/feed', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds).toHaveLength(1)
    expect(result.feeds[0]).toMatchObject({
      url: 'https://news.example/feed',
      title: 'Example News'
    })
    expect(result.site.iconUrl).toBe('https://news.example/favicon.ico')
  })

  it('tries the usual feed paths when the page advertises none', async () => {
    const fetchText = fetcher({
      'https://quiet.example/': respond('<html><head><title>Quiet</title></head></html>'),
      'https://quiet.example/feed': PODCAST
    })
    const result = await discoverFeeds('quiet.example', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual(['https://quiet.example/feed'])
    expect(result.feeds[0].kind).toBe('podcast')
  })

  it('recognises YouTube channels as video feeds', async () => {
    const page = `<html><head><title>Blender - YouTube</title>
      <link rel="alternate" type="application/rss+xml" title="RSS" href="https://www.youtube.com/feeds/videos.xml?channel_id=UCSMOQeBJ2RAnuFungnQOxLg"></head></html>`
    const fetchText = fetcher({
      'https://www.youtube.com/@BlenderOfficial': respond(page),
      'https://www.youtube.com/feeds/videos.xml?channel_id=UCSMOQeBJ2RAnuFungnQOxLg': YOUTUBE
    })
    const result = await discoverFeeds('https://www.youtube.com/@BlenderOfficial', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds[0]).toMatchObject({ title: 'Blender', kind: 'video' })
  })

  describe('path-relative feed paths', () => {
    const quiet = '<html><head><title>Quiet</title></head></html>'
    const tried = (fetchText: ReturnType<typeof fetcher>) =>
      fetchText.mock.calls.map((c) => c[0]).filter((u) => !u.endsWith('/favicon.ico'))

    it('tries the paths under the typed path before the root', async () => {
      const fetchText = fetcher({ 'https://a.example/dave': respond(quiet) })
      await discoverFeeds('https://a.example/dave', fetchText)
      const urls = tried(fetchText).slice(1)
      expect(urls.slice(0, 3)).toEqual([
        'https://a.example/dave/feed',
        'https://a.example/dave/rss',
        'https://a.example/dave/feed.xml'
      ])
      expect(urls.indexOf('https://a.example/feed')).toBe(8)
      expect(urls).toHaveLength(16)
    })

    it('drops a trailing file name and keeps a trailing slash', async () => {
      const a = fetcher({ 'https://a.example/blog/post.html': respond(quiet) })
      await discoverFeeds('https://a.example/blog/post.html?x=1#top', a)
      expect(tried(a)).toContain('https://a.example/blog/feed')
      expect(tried(a)).not.toContain('https://a.example/blog/post.html/feed')
      const b = fetcher({ 'https://a.example/blog/': respond(quiet) })
      await discoverFeeds('https://a.example/blog/', b)
      expect(tried(b)[1]).toBe('https://a.example/blog/feed')
    })

    it('keeps the root list as it was, without duplicates', async () => {
      const fetchText = fetcher({ 'https://a.example/': respond(quiet) })
      await discoverFeeds('https://a.example/', fetchText)
      const urls = tried(fetchText).slice(1)
      expect(urls).toHaveLength(8)
      expect(new Set(urls).size).toBe(8)
      expect(urls[0]).toBe('https://a.example/feed')
    })

    it('still tries the path-relative addresses first when the page answers 403', async () => {
      const fetchText = fetcher({
        'https://a.example/dave': () => ({
          ok: false,
          status: 403,
          url: 'https://a.example/dave',
          contentType: '',
          body: ''
        }),
        'https://a.example/dave/rss/': RSS
      })
      const result = await discoverFeeds('https://a.example/dave', fetchText)
      if (!result.ok) throw new Error(result.error)
      expect(result.feeds.map((f) => f.url)).toEqual(['https://a.example/dave/rss/'])
      expect(tried(fetchText)[1]).toBe('https://a.example/dave/feed')
    })

    it('tries them after advertised candidates fail', async () => {
      const page =
        '<html><head><link rel="alternate" type="application/rss+xml" href="/dead.xml"></head></html>'
      const fetchText = fetcher({
        'https://a.example/blog': respond(page),
        'https://a.example/blog/feed': ATOM
      })
      const result = await discoverFeeds('https://a.example/blog', fetchText)
      if (!result.ok) throw new Error(result.error)
      expect(result.feeds.map((f) => f.url)).toEqual(['https://a.example/blog/feed'])
    })
  })

  it('reports an unreachable site with its status', async () => {
    const down = vi.fn(async (url: string): Promise<FetchResult> => ({
      ok: false,
      status: 0,
      url,
      contentType: '',
      body: '',
      error: { code: 'timeout' }
    }))
    expect(await discoverFeeds('nowhere.example', down)).toEqual({
      ok: false,
      error: 'unreachable',
      cause: { code: 'timeout' }
    })
    expect(await discoverFeeds('gone.example', fetcher({}))).toEqual({
      ok: false,
      error: 'site-error',
      detail: 'HTTP 404'
    })
  })

  it('says so when a reachable site has no feeds', async () => {
    const fetchText = fetcher({
      'https://plain.example/': respond('<html><head><title>Plain</title></head></html>')
    })
    expect(await discoverFeeds('plain.example', fetchText)).toEqual({
      ok: false,
      error: 'no-feeds'
    })
  })

  it('skips feeds a public page advertises on local-network hosts', async () => {
    const page = `<html><head><title>Sly</title>
      <link rel="alternate" type="application/rss+xml" href="http://192.168.1.5/admin.xml">
      <link rel="alternate" type="application/rss+xml" href="/feed.xml"></head></html>`
    const fetchText = fetcher({
      'https://sly.example/': respond(page),
      'https://sly.example/feed.xml': RSS
    })
    const result = await discoverFeeds('sly.example', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual(['https://sly.example/feed.xml'])
    expect(fetchText.mock.calls.map((c) => c[0])).not.toContain('http://192.168.1.5/admin.xml')
  })

  it('still finds feeds at the usual paths when the homepage turns Raven away', async () => {
    const fetchText = fetcher({
      'https://guarded.example/': () => ({
        ok: false,
        status: 403,
        url: 'https://guarded.example/',
        contentType: 'text/html',
        body: ''
      }),
      'https://guarded.example/rss': RSS
    })
    const result = await discoverFeeds('guarded.example', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual(['https://guarded.example/rss'])
  })

  it('reports a refusal, not an outage, when the site answers but blocks everything', async () => {
    const fetchText = fetcher({
      'https://guarded.example/': () => ({
        ok: false,
        status: 403,
        url: 'https://guarded.example/',
        contentType: 'text/html',
        body: ''
      })
    })
    expect(await discoverFeeds('guarded.example', fetchText)).toEqual({
      ok: false,
      error: 'refused',
      detail: 'HTTP 403'
    })
  })

  it('gives up after its overall deadline', async () => {
    const never = vi.fn(() => new Promise<FetchResult>(() => {}))
    expect(await discoverFeeds('slow.example', never, { deadlineMs: 30 })).toEqual({
      ok: false,
      error: 'timeout'
    })
  })
})

const refused = (url: string): FetchResult => ({
  ok: false,
  status: 0,
  url,
  contentType: '',
  body: '',
  error: { code: 'network' }
})

const allowances = (f: ReturnType<typeof fetcher>): (boolean | undefined)[] =>
  f.mock.calls.map((c) => (c as unknown as [string, FetchOptions?])[1]?.allowPrivate)

const asked = (f: ReturnType<typeof fetcher>): string[] => f.mock.calls.map((c) => c[0])

describe('discoverFeeds: scheme', () => {
  it('falls back to http when https cannot connect and no scheme was typed', async () => {
    const fetchText = fetcher({
      'https://old.example/': refused,
      'http://old.example/': respond(
        '<html><head><title>Old</title><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head></html>'
      ),
      'http://old.example/feed.xml': RSS
    })
    const result = await discoverFeeds('old.example', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual(['http://old.example/feed.xml'])
  })

  it('falls back to https when an explicit http address cannot connect', async () => {
    const fetchText = fetcher({
      'http://new.example/feed': refused,
      'https://new.example/feed': RSS
    })
    const result = await discoverFeeds('http://new.example/feed', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual(['https://new.example/feed'])
    expect(asked(fetchText)).toEqual(['http://new.example/feed', 'https://new.example/feed'])
  })

  it('does not retry another scheme when the site answered with an error status', async () => {
    const fetchText = fetcher({})
    await discoverFeeds('gone.example', fetchText)
    expect(asked(fetchText).some((u) => u.startsWith('http://gone.example'))).toBe(false)
  })

  it('says unreachable only when both schemes fail to connect', async () => {
    const fetchText = fetcher({ 'https://dead.example/': refused, 'http://dead.example/': refused })
    expect(await discoverFeeds('dead.example', fetchText)).toEqual({
      ok: false,
      error: 'unreachable',
      cause: { code: 'network' }
    })
  })

  it('says why, as a code, when the fetch gave no reason or broke', async () => {
    const silent = vi.fn(async (url: string): Promise<FetchResult> => ({
      ...refused(url),
      error: undefined
    }))
    expect(await discoverFeeds('quiet.example', silent)).toEqual({
      ok: false,
      error: 'unreachable',
      cause: { code: 'network' }
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = vi.fn(async (): Promise<FetchResult> => {
      throw new Error('An object could not be cloned.')
    })
    expect(await discoverFeeds('broken.example', broken)).toEqual({
      ok: false,
      error: 'unreachable',
      cause: { code: 'check-failed' }
    })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('accepts feed:// and feed:https:// addresses', async () => {
    for (const input of ['feed://news.example/feed', 'feed:https://news.example/feed']) {
      const fetchText = fetcher({ 'https://news.example/feed': RSS })
      const result = await discoverFeeds(input, fetchText)
      if (!result.ok) throw new Error(result.error)
      expect(result.feeds[0].url).toBe('https://news.example/feed')
    }
  })

  it('allows the local network only for the host that was typed, on both schemes', async () => {
    const lan = fetcher({ 'https://nas.local:8080/rss': refused, 'http://nas.local:8080/rss': RSS })
    const result = await discoverFeeds('nas.local:8080/rss', lan)
    if (!result.ok) throw new Error(result.error)
    expect(allowances(lan).every((a) => a === true)).toBe(true)

    const pub = fetcher({ 'https://pub.example/': refused, 'http://pub.example/': refused })
    await discoverFeeds('pub.example', pub)
    expect(pub.mock.calls.length).toBe(2)
    expect(allowances(pub).every((a) => a === false)).toBe(true)
  })

  it('skips a feed a public page advertises on an IPv4-mapped IPv6 loopback address', async () => {
    const page = `<html><head><title>Mapped</title>
      <link rel="alternate" type="application/rss+xml" href="http://[::ffff:7f00:1]/feed">
      <link rel="alternate" type="application/rss+xml" href="/feed.xml"></head></html>`
    const fetchText = fetcher({
      'https://mapped.example/': respond(page),
      'https://mapped.example/feed.xml': RSS
    })
    const result = await discoverFeeds('mapped.example', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual(['https://mapped.example/feed.xml'])
    expect(fetchText.mock.calls.map((c) => c[0])).not.toContain('http://[::ffff:7f00:1]/feed')
  })

  it('lists one feed once when its address differs only by scheme, www or a trailing slash', async () => {
    const page = `<html><head><title>Twins</title>
      <link rel="alternate" type="application/rss+xml" href="http://twins.example/feed">
      <link rel="alternate" type="application/rss+xml" href="https://www.twins.example/feed/"></head></html>`
    const fetchText = fetcher({
      'https://twins.example/': respond(page),
      'http://twins.example/feed': RSS,
      'https://www.twins.example/feed/': RSS
    })
    const result = await discoverFeeds('twins.example', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual(['https://www.twins.example/feed/'])
  })
})

describe('discoverFeeds: candidates', () => {
  it('accepts application/xml links and feed-looking anchors, offering only what parses', async () => {
    const page = `<html><head><title>Links</title>
      <link rel="alternate" type="application/xml" href="/a.xml"></head><body>
      <a href="/podcast.rss">Podcast</a>
      <a href="/subscribe">RSS</a>
      <a href="/about">About us</a>
      <a href="/dead.atom">Atom</a></body></html>`
    const fetchText = fetcher({
      'https://links.example/': respond(page),
      'https://links.example/a.xml': RSS,
      'https://links.example/podcast.rss': PODCAST,
      'https://links.example/subscribe': ATOM
    })
    const result = await discoverFeeds('links.example', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual([
      'https://links.example/a.xml',
      'https://links.example/podcast.rss',
      'https://links.example/subscribe'
    ])
    expect(asked(fetchText)).not.toContain('https://links.example/about')
  })

  it('still tries the usual paths when the only candidates turn out not to be feeds', async () => {
    const page = `<html><head><title>Blog</title></head><body><a href="/newsletter">Subscribe</a></body></html>`
    const fetchText = fetcher({
      'https://blog.example/': respond(page),
      'https://blog.example/newsletter': respond('<html>Sign up</html>'),
      'https://blog.example/feed': RSS
    })
    const result = await discoverFeeds('blog.example', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual(['https://blog.example/feed'])
    expect(asked(fetchText).filter((u) => u.endsWith('/newsletter'))).toHaveLength(1)
  })

  it('never fetches an anchor that points at the local network from a public page', async () => {
    const page = `<html><head><title>X</title></head><body><a href="http://10.0.0.2/feed.xml">RSS</a></body></html>`
    const fetchText = fetcher({ 'https://x.example/': respond(page) })
    await discoverFeeds('x.example', fetchText)
    expect(asked(fetchText)).not.toContain('http://10.0.0.2/feed.xml')
  })

  it('resolves a YouTube channel address straight to its feed without loading the page', async () => {
    const id = 'UCSMOQeBJ2RAnuFungnQOxLg'
    const fetchText = fetcher({
      [`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`]: YOUTUBE
    })
    const result = await discoverFeeds(`https://www.youtube.com/channel/${id}/videos`, fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds[0]).toMatchObject({
      url: `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`,
      kind: 'video'
    })
    expect(asked(fetchText)).toEqual([`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`])
  })
})

describe('discoverFeeds: Apple Podcasts', () => {
  const lookup = 'https://itunes.apple.com/lookup?id=1200361736&entity=podcast'
  const link = 'https://podcasts.apple.com/us/podcast/the-daily/id1200361736'
  const found = (feedUrl: unknown): ((u: string) => FetchResult) =>
    respond(
      JSON.stringify({
        resultCount: 1,
        results: [{ feedUrl, artworkUrl100: 'https://img.example/art.jpg' }]
      }),
      'application/json'
    )

  it('finds the show’s own feed through the iTunes lookup', async () => {
    const fetchText = fetcher({
      [lookup]: found('https://pod.example/feed.xml'),
      'https://pod.example/feed.xml': PODCAST
    })
    const result = await discoverFeeds(`${link}?i=1000123`, fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds[0]).toMatchObject({
      url: 'https://pod.example/feed.xml',
      kind: 'podcast',
      iconUrl: 'https://img.example/art.jpg'
    })
    expect(asked(fetchText)).toEqual([lookup, 'https://pod.example/feed.xml'])
  })

  it('works for any storefront and for links with no show name', async () => {
    const fetchText = fetcher({
      [lookup]: found('https://pod.example/feed.xml'),
      'https://pod.example/feed.xml': PODCAST
    })
    const result = await discoverFeeds('podcasts.apple.com/gb/podcast/id1200361736', fetchText)
    expect(result.ok).toBe(true)
  })

  it('falls back to the page when the lookup has no usable feed address', async () => {
    for (const feedUrl of [undefined, 'javascript:alert(1)', 5]) {
      const fetchText = fetcher({
        [lookup]: found(feedUrl),
        [link]: respond(
          '<html><head><title>The Daily</title><link rel="alternate" type="application/rss+xml" href="https://pod.example/feed.xml"></head></html>'
        ),
        'https://pod.example/feed.xml': PODCAST
      })
      const result = await discoverFeeds(link, fetchText)
      if (!result.ok) throw new Error(result.error)
      expect(result.feeds[0].url).toBe('https://pod.example/feed.xml')
    }
  })

  it('falls back to the page when the lookup fails', async () => {
    const fetchText = fetcher({ [link]: respond('<html><head><title>Daily</title></head></html>') })
    expect(await discoverFeeds(link, fetchText)).toEqual({ ok: false, error: 'no-feeds' })
  })

  it('does not call the lookup for other podcast hosts', async () => {
    const fetchText = fetcher({})
    await discoverFeeds('https://overcast.example/id1200361736', fetchText)
    expect(asked(fetchText).some((u) => u.includes('itunes.apple.com'))).toBe(false)
  })
})

describe('discoverFeeds: Vimeo', () => {
  it.each([
    ['https://vimeo.com/newyorktimes', 'https://vimeo.com/newyorktimes/videos/rss', vimeoUserRss],
    [
      'https://vimeo.com/channels/staffpicks',
      'https://vimeo.com/channels/staffpicks/videos/rss',
      vimeoChannelRss
    ]
  ])(
    'names the feed found for %s with its own title and types it as video',
    async (input, feed, body) => {
      const result = await discoverFeeds(input, fetcher({ [feed]: body }))
      if (!result.ok) throw new Error(result.error)
      const title =
        body === vimeoUserRss ? 'Vimeo / The New York Times’s videos' : 'Vimeo / Vimeo Staff Picks'
      expect(result.feeds).toEqual([expect.objectContaining({ url: feed, title, kind: 'video' })])
    }
  )

  const rss = (title: string) => `<?xml version="1.0"?><rss version="2.0"><channel>
<title>${title}</title><link>https://vimeo.com/newyorktimes</link><description>d</description>
<item><title>A video</title><link>https://vimeo.com/1251800528</link><guid>g1</guid></item></channel></rss>`
  const TITLE = 'Vimeo / The New York Times’s videos'

  it.each([
    ['https://vimeo.com/newyorktimes', 'https://vimeo.com/newyorktimes/videos/rss'],
    ['https://www.vimeo.com/newyorktimes/', 'https://vimeo.com/newyorktimes/videos/rss'],
    ['https://vimeo.com/newyorktimes?ref=x#top', 'https://vimeo.com/newyorktimes/videos/rss'],
    ['https://vimeo.com/channels/staffpicks', 'https://vimeo.com/channels/staffpicks/videos/rss'],
    [
      'https://vimeo.com/channels/staffpicks/videos',
      'https://vimeo.com/channels/staffpicks/videos/rss'
    ],
    ['https://vimeo.com/groups/motion/', 'https://vimeo.com/groups/motion/videos/rss']
  ])('sends %s straight to %s', async (input, feed) => {
    const fetchText = fetcher({ [feed]: rss(TITLE) })
    const result = await discoverFeeds(input, fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds).toHaveLength(1)
    expect(result.feeds[0]).toMatchObject({ url: feed, title: TITLE })
    expect(asked(fetchText)).toEqual([feed])
    expect(result.site.url).toBe(feed.replace('/videos/rss', ''))
  })

  it.each([
    ['https://vimeo.com/newyorktimes/videos', 'https://vimeo.com/newyorktimes/videos/rss'],
    ['https://vimeo.com/groups/motion/videos', 'https://vimeo.com/groups/motion/videos/rss'],
    ['https://vimeo.com/Channels/staffpicks', 'https://vimeo.com/channels/staffpicks/videos/rss'],
    ['https://vimeo.com/GROUPS/motion', 'https://vimeo.com/groups/motion/videos/rss']
  ])('also sends %s to %s', async (input, feed) => {
    const fetchText = fetcher({ [feed]: rss(TITLE) })
    const result = await discoverFeeds(input, fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(asked(fetchText)).toEqual([feed])
  })

  it.each([
    'https://vimeo.com/1251800528',
    'https://vimeo.com/channels/staffpicks/1251800528',
    'https://vimeo.com/newyorktimes/about',
    'https://vimeo.com/channels',
    'https://vimeo.com/groups',
    ...['showcase', 'ondemand', 'album', 'categories', 'watch', 'search'].map(
      (s) => `https://vimeo.com/${s}`
    ),
    ...['features', 'upload', 'settings', 'log_in', 'join'].map((s) => `https://vimeo.com/${s}`),
    'https://vimeo.com/channels/bad%20name',
    'https://vimeo.com/channels/a.b/videos',
    'https://vimeo.com/user%2F..%2Fx'
  ])('does not apply the rule to %s', async (input) => {
    const fetchText = fetcher({})
    await discoverFeeds(input, fetchText)
    expect(asked(fetchText).some((u) => u.endsWith('/videos/rss'))).toBe(false)
  })

  it('falls through to the page’s own alternate link when the guessed feed does not parse', async () => {
    const page = `<html><head><title>Vimeo</title>
<link rel="alternate" type="application/rss+xml" title="Feed" href="https://vimeo.com/feeds/other.rss"></head></html>`
    const fetchText = fetcher({
      'https://vimeo.com/newyorktimes/videos/rss': 'not a feed',
      'https://vimeo.com/newyorktimes': respond(page),
      'https://vimeo.com/feeds/other.rss': rss(TITLE)
    })
    const result = await discoverFeeds('https://vimeo.com/newyorktimes', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual(['https://vimeo.com/feeds/other.rss'])
    const calls = asked(fetchText)
    expect(calls).toContain('https://vimeo.com/newyorktimes/videos/rss')
    expect(calls.indexOf('https://vimeo.com/newyorktimes/videos/rss')).toBeLessThan(
      calls.indexOf('https://vimeo.com/newyorktimes')
    )
  })

  it('falls through when the guessed feed answers 404', async () => {
    const page = `<html><head><title>Vimeo</title>
<link rel="alternate" type="application/rss+xml" title="Feed" href="https://vimeo.com/feeds/other.rss"></head></html>`
    const fetchText = fetcher({
      'https://vimeo.com/newyorktimes': respond(page),
      'https://vimeo.com/feeds/other.rss': rss(TITLE)
    })
    const result = await discoverFeeds('https://vimeo.com/newyorktimes', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(asked(fetchText)).toContain('https://vimeo.com/newyorktimes/videos/rss')
    expect(result.feeds.map((f) => f.url)).toEqual(['https://vimeo.com/feeds/other.rss'])
  })
})

describe('discoverFeeds: POLITICO rule', () => {
  const feedAt = (section: string): string => `https://rss.politico.com/${section}.xml`
  const rss = (title: string): string => RSS.replace('Example News', title)

  it.each([
    'politico.com',
    'https://www.politico.com/',
    'https://www.politico.com/news/2026/12/22/some-story-01224483'
  ])('lists the feeds on the feed host for %s without loading a page', async (input) => {
    const fetchText = fetcher({
      [feedAt('politics-news')]: rss('Politics'),
      [feedAt('congress')]: rss('Congress'),
      [feedAt('defense')]: rss('Defense')
    })
    const result = await discoverFeeds(input, fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => [f.url, f.title])).toEqual([
      [feedAt('politics-news'), 'Politics'],
      [feedAt('congress'), 'Congress'],
      [feedAt('defense'), 'Defense']
    ])
    expect(result.site.url).toBe('https://www.politico.com/')
    expect(asked(fetchText).every((u) => new URL(u).hostname === 'rss.politico.com')).toBe(true)
  })

  it('leaves other sites with a similar name to normal discovery', async () => {
    for (const host of ['www.politico.eu', 'notpolitico.com']) {
      const fetchText = fetcher({})
      await discoverFeeds(`https://${host}/`, fetchText)
      expect(asked(fetchText)[0]).toBe(`https://${host}/`)
      expect(asked(fetchText).some((u) => u.includes('rss.politico.com'))).toBe(false)
    }
  })

  it('carries on as for any other site when no feed loads', async () => {
    const fetchText = fetcher({
      'https://www.politico.com/': (url) => ({
        ok: false,
        status: 403,
        url,
        contentType: 'text/html',
        body: '',
        error: { code: 'human-check' }
      })
    })
    expect(await discoverFeeds('https://www.politico.com/', fetchText)).toEqual({
      ok: false,
      error: 'refused',
      detail: 'HTTP 403'
    })
  })
})

describe('discoverFeeds: GitHub and Medium rules (D2)', () => {
  const atom = (title: string) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
<title>${title}</title><id>x</id><updated>2026-01-01T00:00:00Z</updated>
<entry><title>An entry</title><id>e1</id><link href="https://example.com/e1"/><updated>2026-01-01T00:00:00Z</updated></entry></feed>`
  const feedsOf = (r: Awaited<ReturnType<typeof discoverFeeds>>): string[] => {
    if (!r.ok) throw new Error(r.error)
    return r.feeds.map((f) => f.url)
  }
  const REL = 'https://github.com/vuejs/core/releases.atom'
  const COM = 'https://github.com/vuejs/core/commits.atom'

  it.each([
    'https://github.com/vuejs/core',
    'https://www.github.com/vuejs/core/',
    'https://github.com/vuejs/core?tab=readme#top',
    'https://github.com/vuejs/core/issues',
    'https://github.com/vuejs/core/tree/main/src',
    'https://github.com/vuejs/core/releases/tag/v1',
    'https://github.com/vuejs/core.git'
  ])('lists Releases then Commits for %s without loading a page', async (input) => {
    const fetchText = fetcher({ [REL]: atom('Releases'), [COM]: atom('Commits') })
    const result = await discoverFeeds(input, fetchText)
    expect(feedsOf(result)).toEqual([REL, COM])
    if (result.ok) expect(result.site.url).toBe('https://github.com/vuejs/core')
    expect(asked(fetchText).sort()).toEqual([COM, REL].sort())
  })

  it('lists only the feed that parses', async () => {
    const result = await discoverFeeds(
      'https://github.com/vuejs/core',
      fetcher({ [COM]: atom('Commits') })
    )
    expect(feedsOf(result)).toEqual([COM])
  })

  it('sends a user address to its .atom feed', async () => {
    const feed = 'https://github.com/yyx990803.atom'
    const fetchText = fetcher({ [feed]: atom('Activity') })
    const result = await discoverFeeds('https://github.com/yyx990803', fetchText)
    expect(feedsOf(result)).toEqual([feed])
    if (result.ok) expect(result.site.url).toBe('https://github.com/yyx990803')
    expect(asked(fetchText)).toEqual([feed])
  })

  const MEDIUM_CASES: [string, string][] = [
    ['https://medium.com/@someone', 'https://medium.com/feed/@someone'],
    ['https://www.medium.com/@someone/', 'https://medium.com/feed/@someone'],
    ['https://medium.com/@someone/a-post-abc123', 'https://medium.com/feed/@someone'],
    ['https://medium.com/tag/javascript', 'https://medium.com/feed/tag/javascript'],
    ['https://medium.com/airbnb-engineering', 'https://medium.com/feed/airbnb-engineering'],
    [
      'https://medium.com/airbnb-engineering/a-post-abc123',
      'https://medium.com/feed/airbnb-engineering'
    ],
    ['https://airbnb-engineering.medium.com/', 'https://airbnb-engineering.medium.com/feed'],
    ['https://someone.medium.com/a-post-123', 'https://someone.medium.com/feed']
  ]
  it.each(MEDIUM_CASES)('sends %s straight to %s', async (input, feed) => {
    const fetchText = fetcher({ [feed]: atom('Medium feed') })
    const result = await discoverFeeds(input, fetchText)
    expect(feedsOf(result)).toEqual([feed])
    expect(asked(fetchText)).toEqual([feed])
  })

  const NO_RULE = [
    'https://github.com/orgs/vuejs/people',
    ...['settings', 'marketplace', 'topics', 'explore', 'features', 'about', 'login', 'join'].map(
      (s) => `https://github.com/${s}/thing`
    ),
    ...['sponsors', 'notifications', 'pulls', 'issues', 'search', 'trending', 'collections'].map(
      (s) => `https://github.com/${s}`
    ),
    ...['events', 'enterprise', 'pricing', 'apps', 'new', 'codespaces', 'copilot'].map(
      (s) => `https://github.com/${s}/x`
    ),
    ...['security', 'site', 'customer-stories', 'readme', 'Marketplace'].map(
      (s) => `https://github.com/${s}/x`
    ),
    'https://github.com/vuejs/bad%20name',
    'https://github.com/vuejs/..',
    `https://github.com/vuejs/${'a'.repeat(101)}`,
    `https://github.com/${'a'.repeat(40)}`,
    'https://github.com/-bad',
    'https://github.com/bad%20user',
    'https://github.com/',
    'https://github.com.evil.example/vuejs/core',
    'https://notgithub.com/vuejs/core',
    'https://gist.github.com/vuejs/abc',
    'https://raw.githubusercontent.com/vuejs/core/main/x',
    'https://medium.com/m/signin',
    ...['me', 'plans', 'about', 'membership', 'search', 'topics', 'creators', 'policy'].map(
      (s) => `https://medium.com/${s}`
    ),
    ...['jobs-at-medium', 'new-story', 'settings', 'signin', 'login', 'feed', 'p', '_'].map(
      (s) => `https://medium.com/${s}/x`
    ),
    'https://medium.com/tag',
    'https://medium.com/tag/',
    'https://medium.com/@bad%20name',
    'https://medium.com/@',
    'https://medium.com/tag/bad%20tag',
    `https://medium.com/${'a'.repeat(101)}`,
    'https://medium.com.evil.example/@someone',
    'https://notmedium.com/@someone',
    'https://a.b.medium.com/',
    'https://www.medium.com.evil.example/foo',
    'https://other.example/vuejs/core'
  ]
  it.each(NO_RULE)('does not apply a rule to %s', async (input) => {
    const fetchText = fetcher({})
    await discoverFeeds(input, fetchText)
    // A rule asks for its feed outright; without one the typed address is loaded as a page first.
    const first = fetchText.mock.calls[0] as unknown as [string, FetchOptions?]
    expect(first[1]?.expect).toBe('page')
    expect(asked(fetchText).filter((u) => /\.atom$|\/feed\/(@|tag\/)/.test(u))).toEqual([])
  })

  it.each([
    ['https://github.com/vuejs/core', 'https://github.com/vuejs/core/releases.atom'],
    ['https://medium.com/@someone', 'https://medium.com/feed/@someone']
  ])('falls through to the page when no guessed feed parses (%s)', async (input, guessed) => {
    const page = `<html><head><title>P</title>
<link rel="alternate" type="application/rss+xml" title="Feed" href="https://site.example/other.rss"></head></html>`
    const fetchText = fetcher({
      [input]: respond(page),
      'https://site.example/other.rss': atom('Other')
    })
    const result = await discoverFeeds(input, fetchText)
    expect(feedsOf(result)).toEqual(['https://site.example/other.rss'])
    const calls = asked(fetchText)
    expect(calls).toContain(guessed)
    expect(calls.indexOf(guessed)).toBeLessThan(calls.indexOf(input))
  })
})

describe('discoverFeeds: page expectation (D1)', () => {
  const rss = (title: string) => `<?xml version="1.0"?><rss version="2.0"><channel>
<title>${title}</title><link>https://vimeo.com/newyorktimes</link><description>d</description>
<item><title>A video</title><link>https://vimeo.com/1</link><guid>g1</guid></item></channel></rss>`
  const TITLE = 'Vimeo videos'
  const expectations = (f: ReturnType<typeof fetcher>): [string, string | undefined][] =>
    f.mock.calls.map((c) => {
      const call = c as unknown as [string, FetchOptions?]
      return [call[0], call[1]?.expect]
    })

  it('fetches the typed address as a page, and its candidates and usual paths as feeds', async () => {
    const page = `<html><head><title>S</title>
<link rel="alternate" type="application/rss+xml" href="https://site.example/rss.xml"></head></html>`
    const fetchText = fetcher({
      'https://site.example/': respond(page),
      'https://site.example/rss.xml': rss(TITLE)
    })
    const result = await discoverFeeds('https://site.example/', fetchText)
    expect(result.ok).toBe(true)
    const seen = expectations(fetchText)
    expect(seen[0]).toEqual(['https://site.example/', 'page'])
    expect(seen.slice(1).length).toBeGreaterThan(0)
    for (const [, expect_] of seen.slice(1)) expect(expect_).not.toBe('page')
  })

  it('sends the http fallback as a page too, and common paths as feeds', async () => {
    const fetchText = fetcher({
      'https://site.example/': () => refused('https://site.example/'),
      'http://site.example/': respond('<html><title>S</title></html>')
    })
    await discoverFeeds('site.example', fetchText)
    const seen = expectations(fetchText)
    expect(seen.slice(0, 2)).toEqual([
      ['https://site.example/', 'page'],
      ['http://site.example/', 'page']
    ])
    const rest = seen.slice(2).filter(([u]) => u !== 'http://site.example/')
    expect(rest.length).toBeGreaterThan(0)
    for (const [, expect_] of rest) expect(expect_).not.toBe('page')
  })

  it('does not ask for a page on a site-rule feed', async () => {
    const fetchText = fetcher({
      'https://vimeo.com/newyorktimes/videos/rss': rss(TITLE)
    })
    await discoverFeeds('https://vimeo.com/newyorktimes', fetchText)
    for (const [, expect_] of expectations(fetchText)) expect(expect_).not.toBe('page')
  })

  it('still accepts a feed answered directly under page headers', async () => {
    const fetchText = fetcher({ 'https://site.example/feed.xml': RSS })
    const result = await discoverFeeds('https://site.example/feed.xml', fetchText)
    if (!result.ok) throw new Error(result.error)
    expect(result.feeds.map((f) => f.url)).toEqual(['https://site.example/feed.xml'])
    expect(expectations(fetchText)[0]).toEqual(['https://site.example/feed.xml', 'page'])
  })

  describe('a feed that cannot be read', () => {
    const GARBAGE = '<?xml version="1.0"?><rss><channel><title>Oops'
    const page = (href: string): string =>
      `<html><head><title>Site</title><link rel="alternate" type="application/rss+xml" href="${href}"></head></html>`

    it('is unreadable when an advertised candidate looks like a feed but will not parse', async () => {
      const fetchText = fetcher({
        'https://site.example/': respond(page('/broken.xml')),
        'https://site.example/broken.xml': respond('garbage', 'application/rss+xml')
      })
      expect(await discoverFeeds('site.example', fetchText)).toEqual({
        ok: false,
        error: 'unreadable',
        url: 'https://site.example/broken.xml'
      })
    })

    it('is unreadable when the body starts like a feed under a plain content type', async () => {
      const fetchText = fetcher({
        'https://site.example/': respond(page('/broken')),
        'https://site.example/broken': respond(`\uFEFF \n${GARBAGE}`, 'text/plain')
      })
      expect(await discoverFeeds('site.example', fetchText)).toMatchObject({
        error: 'unreadable',
        url: 'https://site.example/broken'
      })
    })

    it('stays no-feeds when a candidate is generic XML that is not a feed (an oEmbed answer)', async () => {
      const fetchText = fetcher({
        'https://site.example/': respond(page('/oembed')),
        'https://site.example/oembed': respond(
          '<?xml version="1.0" encoding="UTF-8"?>\n<oembed><version>1.0</version></oembed>',
          'application/xml'
        )
      })
      expect(await discoverFeeds('site.example', fetchText)).toEqual({
        ok: false,
        error: 'no-feeds'
      })
    })

    it('stays no-feeds when a candidate is a sitemap or generic JSON', async () => {
      const fetchText = fetcher({
        'https://site.example/': respond(page('/sitemap.xml')),
        'https://site.example/sitemap.xml': respond(
          '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>',
          'text/xml'
        )
      })
      expect(await discoverFeeds('site.example', fetchText)).toEqual({
        ok: false,
        error: 'no-feeds'
      })
    })

    it('stays no-feeds when the candidate answers with HTML', async () => {
      const fetchText = fetcher({
        'https://site.example/': respond(page('/broken')),
        'https://site.example/broken': respond('<html><body>Not a feed</body></html>')
      })
      expect(await discoverFeeds('site.example', fetchText)).toEqual({
        ok: false,
        error: 'no-feeds'
      })
    })

    it('is unreadable when the typed address is itself a broken feed', async () => {
      const fetchText = fetcher({
        'https://news.example/feed': respond(GARBAGE, 'application/rss+xml')
      })
      expect(await discoverFeeds('https://news.example/feed', fetchText)).toEqual({
        ok: false,
        error: 'unreadable',
        url: 'https://news.example/feed'
      })
    })

    it('lets a good feed elsewhere win over an unreadable one', async () => {
      const fetchText = fetcher({
        'https://site.example/': respond(
          `<html><head><link rel="alternate" type="application/rss+xml" href="/broken.xml"><link rel="alternate" type="application/rss+xml" href="/good.xml"></head></html>`
        ),
        'https://site.example/broken.xml': respond(GARBAGE, 'application/rss+xml'),
        'https://site.example/good.xml': RSS
      })
      const result = await discoverFeeds('site.example', fetchText)
      if (!result.ok) throw new Error(result.error)
      expect(result.feeds.map((f) => f.url)).toEqual(['https://site.example/good.xml'])
    })

    it('is unreadable when a usual path holds a broken feed', async () => {
      const fetchText = fetcher({
        'https://site.example/': respond('<html><head><title>Site</title></head></html>'),
        'https://site.example/feed': respond(GARBAGE, 'application/xml')
      })
      expect(await discoverFeeds('site.example', fetchText)).toEqual({
        ok: false,
        error: 'unreadable',
        url: 'https://site.example/feed'
      })
    })

    it('keeps refused when the page answers 403 and nothing looks like a feed', async () => {
      const fetchText = vi.fn(async (url: string): Promise<FetchResult> => ({
        ok: false,
        status: 403,
        url,
        contentType: '',
        body: ''
      }))
      expect(await discoverFeeds('site.example', fetchText)).toEqual({
        ok: false,
        error: 'refused',
        detail: 'HTTP 403'
      })
    })
  })
})
