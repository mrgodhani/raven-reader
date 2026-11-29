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
