// Live smoke check of feed discovery against a corpus of 60 real sites, using the real
// discoverFeeds and fetchText. Network-dependent, so it never runs in `npm test` or CI:
// `npm run test:live-discovery` (RAVEN_LIVE=1). See spec/SPEC-discovery-coverage.md.
// Not part of the renderer's type project (tsconfig.web.json excludes *.live.test.ts): it imports
// the main process's fetchText, which that project can't type. Vitest runs it without type checks.
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { discoverFeeds, type DiscoveryResult } from './discovery'
import { fetchText } from '../../../main/fetch'

interface Site {
  site: string
  expect: 'feed' | 'none'
  reason?: string
}

// 'feed': must offer at least one feed. 'none': recorded as not working (bot wall, no feed,
// refused user agent, needs a site rule); finding a feed there is reported, not a failure.
const CORPUS: Site[] = [
  { site: 'arstechnica.com', expect: 'feed' },
  { site: 'blog.cloudflare.com', expect: 'feed' },
  { site: 'blogto.com', expect: 'feed' },
  { site: 'blogto.com/city', expect: 'feed' },
  { site: 'bsky.app/profile/bsky.app', expect: 'feed' },
  { site: 'css-tricks.com', expect: 'feed' },
  { site: 'daringfireball.net', expect: 'feed' },
  { site: 'dev.to', expect: 'feed' },
  { site: 'eater.com', expect: 'feed' },
  { site: 'ft.com', expect: 'feed' },
  { site: 'ghost.org/blog', expect: 'feed' },
  { site: 'github.blog', expect: 'feed' },
  { site: 'github.com/vuejs/core', expect: 'feed' },
  { site: 'itch.io', expect: 'feed' },
  { site: 'kottke.org', expect: 'feed' },
  { site: 'letterboxd.com/dave', expect: 'feed' },
  { site: 'lobste.rs', expect: 'feed' },
  { site: 'mastodon.social/@Mastodon', expect: 'feed' },
  { site: 'medium.com/airbnb-engineering', expect: 'feed' },
  { site: 'nature.com', expect: 'feed' },
  { site: 'news.ycombinator.com', expect: 'feed' },
  { site: 'npr.org', expect: 'feed' },
  { site: 'openai.com/news', expect: 'feed' },
  { site: 'paulgraham.com', expect: 'feed' },
  { site: 'politico.com', expect: 'feed' },
  { site: 'producthunt.com', expect: 'feed' },
  { site: 'simonwillison.net', expect: 'feed' },
  { site: 'smashingmagazine.com', expect: 'feed' },
  { site: 'squarespace.com/blog', expect: 'feed' },
  { site: 'stackoverflow.blog', expect: 'feed' },
  { site: 'staff.tumblr.com', expect: 'feed' },
  { site: 'techcrunch.com', expect: 'feed' },
  { site: 'testing.googleblog.com', expect: 'feed' },
  { site: 'theguardian.com', expect: 'feed' },
  { site: 'thestar.com', expect: 'feed' },
  { site: 'theverge.com', expect: 'feed' },
  { site: 'thisamericanlife.org', expect: 'feed' },
  { site: 'vox.com', expect: 'feed' },
  { site: 'wired.com', expect: 'feed' },
  { site: 'wordpress.org/news', expect: 'feed' },
  { site: 'www.astralcodexten.com', expect: 'feed' },
  { site: 'xkcd.com', expect: 'feed' },
  { site: 'youtube.com/@veritasium', expect: 'feed' },
  { site: 'anthropic.com/news', expect: 'none', reason: 'publishes no feed' },
  { site: 'apnews.com', expect: 'none', reason: 'bot wall (HTTP 403)' },
  { site: 'bbc.com/news', expect: 'none', reason: 'publishes no feed on this page' },
  { site: 'bloomberg.com', expect: 'none', reason: 'bot wall' },
  { site: 'cbc.ca', expect: 'none', reason: 'times out for non-browser clients' },
  { site: 'cnn.com', expect: 'none', reason: 'publishes no feed' },
  { site: 'craigslist.org', expect: 'none', reason: 'publishes no feed at the root' },
  { site: 'economist.com', expect: 'none', reason: 'refuses the Raven user agent (HTTP 403)' },
  { site: 'nytimes.com', expect: 'none', reason: 'refuses the Raven user agent (HTTP 403)' },
  {
    site: 'nytimes.com/section/technology',
    expect: 'none',
    reason: 'refuses the Raven user agent (HTTP 403)'
  },
  { site: 'pinboard.in', expect: 'none', reason: 'publishes no feed at the root' },
  { site: 'reddit.com/r/programming', expect: 'none', reason: 'needs a site rule' },
  { site: 'reuters.com', expect: 'none', reason: 'refuses the Raven user agent (HTTP 401)' },
  { site: 'shopify.com/blog', expect: 'none', reason: 'publishes no feed' },
  { site: 'soundcloud.com/forss', expect: 'none', reason: 'needs a site rule' },
  { site: 'steamcommunity.com', expect: 'none', reason: 'publishes no feed' },
  { site: 'torontolife.com', expect: 'none', reason: 'refuses the Raven user agent (HTTP 403)' },
  { site: 'washingtonpost.com', expect: 'none', reason: 'bot wall' }
]

const CONCURRENCY = 6
const SITE_DEADLINE_MS = 25_000
const TEST_TIMEOUT_MS = 10 * 60_000

const fetcher = (u: string, o?: unknown) =>
  fetchText(u, o as Parameters<typeof fetchText>[1]) as ReturnType<
    Parameters<typeof discoverFeeds>[1]
  >

interface Outcome {
  site: string
  expect: Site['expect']
  got: 'feed' | 'none'
  detail: string
  retried: boolean
}

function describeResult(r: DiscoveryResult): { got: 'feed' | 'none'; detail: string } {
  if (r.ok) return { got: 'feed', detail: r.feeds.map((f) => f.url).join(' ') }
  if (r.error === 'unreachable')
    return { got: 'none', detail: `unreachable ${JSON.stringify(r.cause)}` }
  if (r.error === 'refused' || r.error === 'site-error')
    return { got: 'none', detail: `${r.error} ${r.detail}` }
  return { got: 'none', detail: r.error }
}

const isNetworkFailure = (r: DiscoveryResult): boolean =>
  !r.ok && (r.error === 'unreachable' || r.error === 'timeout')

async function check(entry: Site): Promise<Outcome> {
  const run = () => discoverFeeds(entry.site, fetcher, { deadlineMs: SITE_DEADLINE_MS })
  let result = await run()
  let retried = false
  if (entry.expect === 'feed' && isNetworkFailure(result)) {
    retried = true
    result = await run()
  }
  return { site: entry.site, expect: entry.expect, retried, ...describeResult(result) }
}

async function runAll(sites: Site[]): Promise<Outcome[]> {
  const out: Outcome[] = new Array(sites.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < sites.length) {
      const i = next++
      out[i] = await check(sites[i])
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  return out
}

describe.skipIf(!process.env.RAVEN_LIVE)('live discovery corpus', () => {
  it(
    'finds feeds on every site that used to work, and reports drift',
    async () => {
      const outcomes = await runAll(CORPUS)
      const lines = outcomes.map(
        (o) =>
          `${o.site.padEnd(34)} ${o.expect.padEnd(5)} ${o.got.padEnd(5)} ${o.detail}${o.retried ? ' (retried)' : ''}`
      )
      console.log(`\nsite / expected / got / detail\n${lines.join('\n')}`)

      const notices = outcomes.filter((o) => o.expect === 'none' && o.got === 'feed')
      for (const o of notices) console.warn(`NOTICE ${o.site} now finds a feed: ${o.detail}`)

      const drift = outcomes.filter((o) => o.expect === 'feed' && o.got === 'none')
      const message = drift.map((o) => `DRIFT ${o.site}: expected a feed, got ${o.detail}`)
      expect(message).toEqual([])
    },
    TEST_TIMEOUT_MS
  )
})
