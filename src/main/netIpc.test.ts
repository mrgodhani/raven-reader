// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { FetchResult } from '../shared/types'
import { createNetHandlers, type NetDeps } from './netIpc'

const OK: FetchResult = {
  ok: true,
  status: 200,
  url: 'https://site.example/feed',
  contentType: 'text/xml',
  body: '<rss/>'
}

function setup() {
  const fetchText = vi.fn<NetDeps['fetchText']>(async () => OK)
  return { fetchText, handlers: createNetHandlers({ fetchText }) }
}

describe('net fetchText', () => {
  it('fetches a feed with the defaults when no options are sent', async () => {
    const { fetchText, handlers } = setup()
    for (const options of [undefined, null, {}]) {
      expect(await handlers.fetchText('https://site.example/feed', options)).toBe(OK)
    }
    expect(fetchText).toHaveBeenCalledTimes(3)
    expect(fetchText).toHaveBeenLastCalledWith('https://site.example/feed', {
      timeoutMs: 15_000,
      allowPrivate: false,
      expect: 'feed'
    })
  })

  it.each([undefined, 5, null, {}])('refuses the address %j without fetching', async (url) => {
    const { fetchText, handlers } = setup()
    expect(await handlers.fetchText(url, {})).toEqual({
      ok: false,
      status: 0,
      url: '',
      contentType: '',
      body: '',
      error: { code: 'not-web-address' }
    })
    expect(fetchText).not.toHaveBeenCalled()
  })

  it.each([
    [1, 1_000],
    [999_999, 20_000],
    [5_000, 5_000],
    ['5000', 15_000],
    [undefined, 15_000]
  ])('turns the timeout %j into %i', async (sent, used) => {
    const { fetchText, handlers } = setup()
    await handlers.fetchText('https://site.example', { timeoutMs: sent })
    expect(fetchText.mock.calls[0][1]).toMatchObject({ timeoutMs: used })
  })

  it('allows private addresses only for exactly true', async () => {
    const { fetchText, handlers } = setup()
    for (const allowPrivate of [true, 1, 'true', {}, false]) {
      await handlers.fetchText('http://192.168.1.2/feed', { allowPrivate })
    }
    expect(
      fetchText.mock.calls.map((c) => (c[1] as { allowPrivate: boolean }).allowPrivate)
    ).toEqual([true, false, false, false, false])
  })

  it('expects a page only for exactly page, else a feed', async () => {
    const { fetchText, handlers } = setup()
    for (const expectKind of ['page', 'PAGE', 5, undefined]) {
      await handlers.fetchText('https://site.example', { expect: expectKind })
    }
    expect(fetchText.mock.calls.map((c) => (c[1] as { expect: string }).expect)).toEqual([
      'page',
      'feed',
      'feed',
      'feed'
    ])
  })

  describe('allowPrivate', () => {
    it.each([
      'http://192.168.1.2/feed',
      'http://localhost:8080/feed',
      'http://[::1]/feed',
      'http://nas.local/feed'
    ])('is honoured for the private address %s', async (url) => {
      const { fetchText, handlers } = setup()
      await handlers.fetchText(url, { allowPrivate: true })
      expect(fetchText.mock.calls[0][1].allowPrivate).toBe(true)
    })

    it.each(['https://site.example/feed', 'https://8.8.8.8/feed', 'not a url', 'http://'])(
      'is dropped for %s, which is not itself a private host',
      async (url) => {
        const { fetchText, handlers } = setup()
        await handlers.fetchText(url, { allowPrivate: true })
        expect(fetchText.mock.calls[0][1].allowPrivate).toBe(false)
      }
    )

    it('stays off for a private address when the caller did not ask', async () => {
      const { fetchText, handlers } = setup()
      await handlers.fetchText('http://192.168.1.2/feed', {})
      expect(fetchText.mock.calls[0][1].allowPrivate).toBe(false)
    })
  })
})
