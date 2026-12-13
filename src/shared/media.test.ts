import { describe, expect, it } from 'vitest'
import { vimeoFrom } from './media'

const ID = '1047327390'
const HASH = 'a1b2c3d4e5'

describe('vimeoFrom', () => {
  describe('player URLs', () => {
    it('reads the id from a player URL without a hash', () => {
      expect(
        vimeoFrom({ playerUrl: `https://player.vimeo.com/video/${ID}`, durationSec: 959 })
      ).toEqual({ kind: 'video', provider: 'vimeo', videoId: ID, durationSec: 959 })
    })

    it('reads the hash from h= and ignores other query parameters', () => {
      expect(
        vimeoFrom({
          playerUrl: `https://player.vimeo.com/video/${ID}?h=${HASH}&badge=0&autopause=1`,
          durationSec: 12
        })
      ).toEqual({ kind: 'video', provider: 'vimeo', videoId: ID, hash: HASH, durationSec: 12 })
    })

    it('prefers the player URL over the link', () => {
      expect(
        vimeoFrom({
          playerUrl: `https://player.vimeo.com/video/${ID}`,
          link: 'https://vimeo.com/42',
          durationSec: 0
        })?.videoId
      ).toBe(ID)
    })

    it('drops a hash that is not 6–32 lowercase hex but keeps the video', () => {
      for (const h of ['ABCDEF12', 'abc', 'a'.repeat(33), 'zzzzzzzz', '']) {
        const media = vimeoFrom({
          playerUrl: `https://player.vimeo.com/video/${ID}?h=${encodeURIComponent(h)}`,
          durationSec: 1
        })
        expect(media, h).toEqual({ kind: 'video', provider: 'vimeo', videoId: ID, durationSec: 1 })
        expect(media && 'hash' in media, h).toBe(false)
      }
    })

    it('falls back to the link when the player URL has no valid id', () => {
      expect(
        vimeoFrom({
          playerUrl: 'https://player.vimeo.com/video/abc',
          link: `https://vimeo.com/${ID}`,
          durationSec: 3
        })
      ).toEqual({ kind: 'video', provider: 'vimeo', videoId: ID, durationSec: 3 })
    })

    it('rejects lookalike player hosts and non-http schemes', () => {
      for (const playerUrl of [
        `https://player.vimeo.com.evil.example/video/${ID}`,
        `https://notplayer.vimeo.com/video/${ID}`,
        `ftp://player.vimeo.com/video/${ID}`,
        `javascript://player.vimeo.com/video/${ID}`,
        `https://player.vimeo.com/other/${ID}`,
        'not a url'
      ]) {
        expect(vimeoFrom({ playerUrl, durationSec: 0 }), playerUrl).toBeUndefined()
      }
    })
  })

  describe('item links', () => {
    it.each([
      [`https://vimeo.com/${ID}`, undefined],
      [`http://vimeo.com/${ID}`, undefined],
      [`https://www.vimeo.com/${ID}`, undefined],
      [`https://vimeo.com/${ID}/`, undefined],
      [`https://vimeo.com/${ID}?share=copy`, undefined],
      [`https://vimeo.com/${ID}/${HASH}`, HASH],
      [`https://vimeo.com/channels/staffpicks/${ID}`, undefined],
      [`https://vimeo.com/groups/shortfilms/videos/${ID}`, undefined]
    ])('accepts %s', (link, hash) => {
      const expected = hash
        ? { kind: 'video', provider: 'vimeo', videoId: ID, hash, durationSec: 5 }
        : { kind: 'video', provider: 'vimeo', videoId: ID, durationSec: 5 }
      expect(vimeoFrom({ link, durationSec: 5 })).toEqual(expected)
    })

    it.each([
      'https://vimeo.com/channels/staffpicks',
      'https://vimeo.com/newyorktimes',
      'https://vimeo.com/',
      `https://vimeo.com.evil.example/${ID}`,
      `https://notvimeo.com/${ID}`,
      `https://evil.example/vimeo.com/${ID}`,
      `ftp://vimeo.com/${ID}`,
      `file://vimeo.com/${ID}`,
      'https://vimeo.com/12ab34',
      `https://vimeo.com/${'1'.repeat(16)}`,
      `https://vimeo.com/${ID}/NOTHEX`,
      `https://vimeo.com/channels/staffpicks/${ID}/extra`,
      `https://vimeo.com/groups/shortfilms/${ID}`
    ])('rejects %s', (link) => {
      expect(vimeoFrom({ link, durationSec: 0 })).toBeUndefined()
    })

    it('accepts an id of exactly 15 digits', () => {
      const id = '1'.repeat(15)
      expect(vimeoFrom({ link: `https://vimeo.com/${id}`, durationSec: 0 })?.videoId).toBe(id)
    })
  })

  it('returns undefined when neither address is given', () => {
    expect(vimeoFrom({ durationSec: 10 })).toBeUndefined()
    expect(vimeoFrom({ playerUrl: '', link: '', durationSec: 10 })).toBeUndefined()
  })

  it('turns a negative or non-finite duration into 0', () => {
    for (const durationSec of [-5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(vimeoFrom({ link: `https://vimeo.com/${ID}`, durationSec })?.durationSec).toBe(0)
    }
  })
})
