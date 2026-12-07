// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { FetchResult } from '../../shared/types'
import { LATEST_LINUX_INFO_URL } from '../../shared/update'
import { createLatestVersion } from './latestVersion'

const answer = (body: string, init: Partial<FetchResult> = {}): FetchResult => ({
  ok: true,
  status: 200,
  url: 'https://release-assets.githubusercontent.com/x',
  contentType: 'application/octet-stream',
  body,
  ...init
})

const yml = `version: 2.1.0
files:
  - url: raven-reader-2.1.0-x86_64.AppImage
    sha512: abc==
    size: 1
path: raven-reader-2.1.0-x86_64.AppImage
sha512: abc==
releaseDate: '2026-12-06T10:00:00.000Z'
`

describe('createLatestVersion', () => {
  it('reads the version of the newest release from its Linux metadata', async () => {
    const fetch = vi.fn(async () => answer(yml))
    expect(await createLatestVersion(fetch)()).toEqual({ ok: true, version: '2.1.0' })
    expect(fetch).toHaveBeenCalledWith(
      LATEST_LINUX_INFO_URL,
      expect.objectContaining({ maxBytes: 64 * 1024 })
    )
  })

  it('never asks to reach the reader’s own network', async () => {
    const fetch = vi.fn(async () => answer(yml))
    await createLatestVersion(fetch)()
    expect(fetch.mock.calls[0]).not.toContainEqual(expect.objectContaining({ allowPrivate: true }))
  })

  it('reads a quoted version', async () => {
    const fetch = async (): Promise<FetchResult> => answer(`version: '2.1.0'\nfiles: []\n`)
    expect(await createLatestVersion(fetch)()).toEqual({ ok: true, version: '2.1.0' })
  })

  it('passes a fetch failure through as its code', async () => {
    const fetch = async (): Promise<FetchResult> =>
      answer('', { ok: false, status: 0, error: { code: 'proxy-unreachable' } })
    expect(await createLatestVersion(fetch)()).toEqual({
      ok: false,
      error: { code: 'proxy-unreachable' }
    })
  })

  it('reports an HTTP error status', async () => {
    const fetch = async (): Promise<FetchResult> => answer('Not Found', { ok: false, status: 404 })
    expect(await createLatestVersion(fetch)()).toEqual({
      ok: false,
      error: { code: 'http', status: 404 }
    })
  })

  it('refuses metadata without a valid version', async () => {
    for (const body of ['files: []\n', 'version: latest\n', 'version: v2.1.0\n', '<html>']) {
      const fetch = async (): Promise<FetchResult> => answer(body)
      expect(await createLatestVersion(fetch)()).toEqual({
        ok: false,
        error: { code: 'update-failed' }
      })
    }
  })

  it('refuses a body that was cut off at the size limit', async () => {
    const fetch = async (): Promise<FetchResult> => answer(yml, { truncated: true })
    expect(await createLatestVersion(fetch)()).toEqual({
      ok: false,
      error: { code: 'update-failed' }
    })
  })

  it('reads only the top-level version, not one inside a file entry', async () => {
    const body = `files:\n  - url: x\n    version: 9.9.9\nversion: 2.1.0\n`
    const fetch = async (): Promise<FetchResult> => answer(body)
    expect(await createLatestVersion(fetch)()).toEqual({ ok: true, version: '2.1.0' })
  })
})
