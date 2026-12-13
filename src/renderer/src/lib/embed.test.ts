import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { EmbeddedVideo } from '@shared/types'
import { embedUrl } from './embed'

const youtube = (videoId: string): EmbeddedVideo => ({
  kind: 'video',
  provider: 'youtube',
  videoId,
  durationSec: 0
})
const vimeo = (videoId: string, hash?: string): EmbeddedVideo =>
  hash === undefined
    ? { kind: 'video', provider: 'vimeo', videoId, durationSec: 0 }
    : { kind: 'video', provider: 'vimeo', videoId, hash, durationSec: 0 }

describe('embedUrl', () => {
  it('builds the privacy-enhanced YouTube player address', () => {
    expect(embedUrl(youtube('aqz-KE-bpKQ'))).toBe(
      'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?autoplay=1&rel=0&modestbranding=1'
    )
  })

  it('builds the Vimeo player address with do-not-track', () => {
    expect(embedUrl(vimeo('76979871'))).toBe(
      'https://player.vimeo.com/video/76979871?autoplay=1&dnt=1'
    )
  })

  it('adds the unlisted hash to the Vimeo address only when there is one', () => {
    expect(embedUrl(vimeo('76979871', 'f1e2d3c4b5'))).toBe(
      'https://player.vimeo.com/video/76979871?autoplay=1&dnt=1&h=f1e2d3c4b5'
    )
    expect(embedUrl(vimeo('76979871', ''))).not.toContain('h=')
    expect(embedUrl(vimeo('76979871'))).not.toContain('h=')
  })

  it('always asks Vimeo not to track, with or without a hash', () => {
    for (const media of [vimeo('1'), vimeo('1', 'abcdef')]) {
      expect(new URL(embedUrl(media)).searchParams.get('dnt')).toBe('1')
    }
  })

  it('encodes the id and hash so neither can change the address', () => {
    const yt = new URL(embedUrl(youtube('a/b?c=d#e')))
    expect(yt.origin).toBe('https://www.youtube-nocookie.com')
    expect(yt.pathname).toBe('/embed/a%2Fb%3Fc%3Dd%23e')
    expect(yt.hash).toBe('')

    const vm = new URL(embedUrl(vimeo('1/../x?y', 'ab&dnt=0#z')))
    expect(vm.origin).toBe('https://player.vimeo.com')
    expect(vm.pathname).toBe('/video/1%2F..%2Fx%3Fy')
    expect(vm.searchParams.getAll('dnt')).toEqual(['1'])
    expect(vm.searchParams.get('h')).toBe('ab&dnt=0#z')
    expect(vm.hash).toBe('')
  })
})

// The renderer's Content-Security-Policy lets frames load from the two player hosts and nothing
// else. jsdom doesn't enforce the meta tag, so the component tests would pass without it.
describe('frame-src in the renderer CSP', () => {
  const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8')
  const policy = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/)?.[1]
  const directive = (name: string): string[] | undefined =>
    policy
      ?.split(';')
      .map((part) => part.trim().split(/\s+/))
      .find(([key]) => key === name)
      ?.slice(1)

  it('is found in index.html', () => {
    expect(policy).toBeTruthy()
  })

  it('allows exactly the YouTube nocookie and Vimeo player origins', () => {
    expect(directive('frame-src')).toEqual([
      'https://www.youtube-nocookie.com',
      'https://player.vimeo.com'
    ])
  })

  it('allows every origin embedUrl writes', () => {
    const origins = [youtube('x'), vimeo('1', 'h')].map((media) => new URL(embedUrl(media)).origin)
    expect(new Set(directive('frame-src'))).toEqual(new Set(origins))
  })

  it('names the Vimeo player in no other directive', () => {
    const others = policy
      ?.split(';')
      .map((part) => part.trim())
      .filter((part) => !part.startsWith('frame-src'))
    expect(others?.some((part) => part.includes('vimeo'))).toBe(false)
  })
})
