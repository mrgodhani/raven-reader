import { describe, expect, it, vi } from 'vitest'
import type { FetchResult } from '@shared/types'
import { discoverFeeds } from './discovery'
import { ATOM, PODCAST, RSS, YOUTUBE } from './__fixtures__/feeds'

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

  it('reports an unreachable site with its status', async () => {
    const down = vi.fn(async (url: string): Promise<FetchResult> => ({
      ok: false,
      status: 0,
      url,
      contentType: '',
      body: '',
      error: 'getaddrinfo ENOTFOUND'
    }))
    expect(await discoverFeeds('nowhere.example', down)).toEqual({
      ok: false,
      error: 'unreachable',
      detail: 'getaddrinfo ENOTFOUND'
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
