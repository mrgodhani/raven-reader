import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { EmbeddedVideo } from '@shared/types'
import { embedUrl } from '@/lib/embed'
import VideoEmbed from './VideoEmbed.vue'

enableAutoUnmount(afterEach)

const youtube: EmbeddedVideo = {
  kind: 'video',
  provider: 'youtube',
  videoId: 'aqz-KE-bpKQ',
  durationSec: 635
}
const vimeo: EmbeddedVideo = {
  kind: 'video',
  provider: 'vimeo',
  videoId: '76979871',
  hash: 'f1e2d3c4b5',
  durationSec: 62
}

describe('VideoEmbed', () => {
  for (const media of [youtube, vimeo]) {
    describe(media.provider, () => {
      const embed = () =>
        mount(VideoEmbed, {
          props: { media, title: 'Clip', poster: 'https://img.example/p.jpg', durationSec: 62 }
        })

      it('loads no player until the reader presses play', () => {
        const w = embed()
        expect(w.find('iframe').exists()).toBe(false)
        expect(w.get('button').attributes('aria-label')).toBe('Play Clip')
        expect(w.get('img').attributes('src')).toBe('https://img.example/p.jpg')
        expect(w.text()).toContain('1:02')
      })

      it('loads the provider’s player on press', async () => {
        const w = embed()
        await w.get('button').trigger('click')
        const iframe = w.get('iframe')
        expect(iframe.attributes('src')).toBe(embedUrl(media))
        expect(iframe.attributes('title')).toBe('Clip')
        expect(iframe.attributes('allow')).toBe(
          'autoplay; encrypted-media; picture-in-picture; fullscreen'
        )
        expect(iframe.attributes('referrerpolicy')).toBe('strict-origin-when-cross-origin')
        expect(iframe.element.closest('[dir="ltr"]')).not.toBeNull()
        expect(w.find('button').exists()).toBe(false)
      })
    })
  }

  it('sends the Vimeo player to Vimeo, not YouTube', async () => {
    const w = mount(VideoEmbed, { props: { media: vimeo, title: 'Clip', durationSec: 0 } })
    await w.get('button').trigger('click')
    expect(w.get('iframe').attributes('src')).toMatch(/^https:\/\/player\.vimeo\.com\/video\//)
  })
})
