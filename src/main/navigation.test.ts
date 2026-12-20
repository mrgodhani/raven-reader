// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { frameNavigationAllowed, redirectAllowed, topNavigation } from './navigation'

const APP = 'app://raven'
const DEV = 'http://localhost:5173'
const EMBEDS = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com']

describe('topNavigation', () => {
  it('stays for the app’s own pages (a reload, or the dev server’s full reload)', () => {
    expect(topNavigation('app://raven/index.html', APP)).toBe('stay')
    expect(topNavigation('http://localhost:5173/', DEV)).toBe('stay')
    expect(topNavigation('http://localhost:5173/index.html?x=1', DEV)).toBe('stay')
  })

  it('sends web and mail links to the system instead of opening them in the window', () => {
    expect(topNavigation('https://example.com/post', APP)).toBe('open-externally')
    expect(topNavigation('http://example.com/post', APP)).toBe('open-externally')
    expect(topNavigation('mailto:someone@example.com', APP)).toBe('open-externally')
  })

  it('refuses anything else', () => {
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'app://evil/index.html',
      'smb://host/share',
      'ms-msdt:/id',
      'about:blank',
      'not a url',
      ''
    ]) {
      expect(topNavigation(url, APP)).toBe('refuse')
    }
  })

  it('doesn’t take a dev-server look-alike for the app', () => {
    expect(topNavigation('http://localhost:51730/', DEV)).toBe('open-externally')
    expect(topNavigation('http://localhost.evil.example:5173/', DEV)).toBe('open-externally')
    // Not an address at all (the port isn't a number), so it goes nowhere.
    expect(topNavigation('http://localhost:5173.evil.example/', DEV)).toBe('refuse')
  })
})

describe('frameNavigationAllowed', () => {
  it('lets an embedded player navigate within its own origin', () => {
    expect(frameNavigationAllowed('https://www.youtube-nocookie.com/embed/abc', EMBEDS)).toBe(true)
    expect(frameNavigationAllowed('https://player.vimeo.com/video/1?h=2', EMBEDS)).toBe(true)
  })

  it('refuses every other frame navigation', () => {
    for (const url of [
      'https://www.youtube.com/watch?v=abc',
      'http://www.youtube-nocookie.com/embed/abc',
      'https://www.youtube-nocookie.com.evil.example/embed',
      'app://raven/index.html',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'about:blank',
      ''
    ]) {
      expect(frameNavigationAllowed(url, EMBEDS)).toBe(false)
    }
  })
})

describe('redirectAllowed', () => {
  it('lets the main frame be redirected only within the app’s origin', () => {
    expect(redirectAllowed('app://raven/index.html', APP)).toBe(true)
    expect(redirectAllowed('http://localhost:5173/x', DEV)).toBe(true)
    expect(redirectAllowed('https://example.com/', APP)).toBe(false)
    expect(redirectAllowed('file:///etc/passwd', APP)).toBe(false)
    expect(redirectAllowed('', APP)).toBe(false)
  })
})
