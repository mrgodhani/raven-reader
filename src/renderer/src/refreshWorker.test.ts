import { describe, expect, it, vi } from 'vitest'
import type { RefreshWorkerApi } from '@shared/types'
import { parseFeed } from './lib/feedparse'
import { startRefreshWorker } from './refreshWorker'

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>https://a.example/</link>
<item><guid>1</guid><title>One</title><link>https://a.example/1</link><pubDate>Mon, 30 Nov 2026 10:00:00 GMT</pubDate><description>x</description></item>
</channel></rss>`

// Shaped like blogTO's feed: declares atom, dc and xlink, but uses media: without declaring it.
const UNDECLARED_MEDIA = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xlink="http://www.w3.org/1999/xlink"><channel>
<title>City Guide</title><link>https://city.example</link>
<item><title>A bakery opens</title><link>https://city.example/bakery/</link><guid>bakery</guid>
<description>&lt;p&gt;Fresh bread &amp;amp; pastries.&lt;/p&gt;</description><dc:creator>Sam Lee</dc:creator>
<media:content medium="image" type="image/jpeg" url="https://cdn.city.example/a.jpg" width="1200"><media:title>Bakery</media:title></media:content></item>
</channel></rss>`

function fakeApi() {
  let handler: (id: number, text: string, url: string) => void = () => {}
  const api = {
    onParse: vi.fn((h: typeof handler) => (handler = h)),
    reply: vi.fn(),
    fail: vi.fn(),
    ready: vi.fn()
  } satisfies RefreshWorkerApi
  return { api, ask: (id: number, text: string, url: string) => handler(id, text, url) }
}

describe('refresh worker', () => {
  it('says it is ready only once it is listening', () => {
    const { api } = fakeApi()
    startRefreshWorker(api)
    expect(api.onParse).toHaveBeenCalledTimes(1)
    expect(api.ready).toHaveBeenCalledTimes(1)
  })

  it('answers with exactly what the reader’s parser finds', () => {
    const { api, ask } = fakeApi()
    startRefreshWorker(api)
    ask(7, RSS, 'https://a.example/feed')
    const expected = parseFeed(RSS, 'https://a.example/feed')!
    expect(api.reply).toHaveBeenCalledWith(7, {
      siteUrl: expected.siteUrl,
      kind: expected.kind,
      items: expected.items
    })
    expect(expected.items).toHaveLength(1)
  })

  it('parses a feed that uses a namespace prefix it never declares', () => {
    const { api, ask } = fakeApi()
    startRefreshWorker(api)
    ask(3, UNDECLARED_MEDIA, 'https://city.example/rss/articles.xml')
    expect(api.reply).toHaveBeenCalledWith(3, {
      siteUrl: 'https://city.example',
      kind: 'article',
      items: [
        expect.objectContaining({
          guid: 'bakery',
          title: 'A bakery opens',
          author: 'Sam Lee',
          thumbnail: 'https://cdn.city.example/a.jpg'
        })
      ]
    })
  })

  it('answers null for text that is not a feed', () => {
    const { api, ask } = fakeApi()
    startRefreshWorker(api)
    ask(1, '<html><body>nope</body></html>', 'https://a.example/')
    expect(api.reply).toHaveBeenCalledWith(1, null)
  })

  it('reports a parser that throws instead of going quiet', () => {
    const { api, ask } = fakeApi()
    startRefreshWorker(api, () => {
      throw new Error('boom')
    })
    ask(2, 'x', 'https://a.example/')
    expect(api.fail).toHaveBeenCalledWith(2, 'boom')
    expect(api.reply).not.toHaveBeenCalled()
  })
})
