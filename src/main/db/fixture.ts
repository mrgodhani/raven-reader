// A large generated library for the performance test: 100 feeds in 8 folders, a slice of them
// in a sync account, mostly-read articles with realistic bodies. Seeded from a fixed random
// sequence so every run measures the same data.
import type { Db } from './index'

export interface LargeFixture {
  articles: number
  /** The "now" the dates are spread backwards from. */
  now: Date
}

// A few hundred words with a long tail, so some queries match a lot of articles ("update") and
// most match few, like real text. The first words are the common ones.
const HEAD = (
  'update review guide story market design release weekly notes new how why what week ' +
  'reader feed article podcast episode rust compiler garden coffee travel cinema science climate ' +
  'energy health future history interview analysis opinion launch security privacy network ' +
  'database browser desktop'
).split(' ')
const WORDS = [...HEAD, ...Array.from({ length: 3000 }, (_, i) => `term${(i * 7919) % 100003}x`)]

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

export function seedLargeLibrary(db: Db, { articles, now }: LargeFixture): void {
  const rand = rng(42)
  // Cubing the random number skews picks towards the head of the list.
  const pick = (): string => WORDS[Math.floor(rand() ** 3 * WORDS.length)]
  const sentence = (n: number): string => Array.from({ length: n }, pick).join(' ')
  const c = db.$client
  const folder = c.prepare('insert into folders (id, name, account_id) values (?, ?, ?)')
  const feed = c.prepare(
    `insert into feeds (id, title, url, site_url, folder_id, color, kind, status, account_id)
     values (?, ?, ?, ?, ?, '#2F5D8A', 'article', 'ok', ?)`
  )
  const article = c.prepare(
    `insert into articles (id, feed_id, title, url, published_at, summary, content_html,
       reading_minutes, is_read, is_favourite)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  c.transaction(() => {
    for (let i = 0; i < 8; i++) folder.run(`fo${i}`, `Folder ${i}`, null)
    for (let i = 0; i < 100; i++) {
      // Feeds 90–99 belong to a sync account.
      const account = i >= 90 ? 'acct1' : null
      feed.run(
        `f${i}`,
        `${pick()} ${pick()} ${i}`,
        `https://f${i}.example/feed.xml`,
        `https://f${i}.example`,
        account ? null : `fo${i % 8}`,
        account
      )
    }
    const span = 2 * 365 * 24 * 3600 * 1000
    for (let i = 0; i < articles; i++) {
      const feedId = `f${Math.floor(rand() * 100)}`
      const at = new Date(now.getTime() - Math.floor(rand() * span)).toISOString()
      const body = `<p>${sentence(300)}</p>`
      article.run(
        `${feedId}:a${i}`,
        feedId,
        sentence(6),
        `https://x.example/${i}`,
        at,
        sentence(30),
        body,
        2,
        rand() < 0.75 ? 1 : 0,
        rand() < 0.02 ? 1 : 0
      )
    }
  })()
}
