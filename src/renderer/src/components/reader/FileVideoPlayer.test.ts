import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import FileVideoPlayer from './FileVideoPlayer.vue'

const props = {
  src: 'https://v.example/ep.mp4',
  type: 'video/mp4',
  title: 'Episode 4',
  durationSec: 125,
  poster: 'https://v.example/poster.jpg'
}

describe('FileVideoPlayer', () => {
  it('renders a native video with controls that loads nothing until played', () => {
    const w = mount(FileVideoPlayer, { props })
    const video = w.get('video')
    expect(video.attributes('controls')).toBeDefined()
    expect(video.attributes('preload')).toBe('none')
    expect(video.attributes('poster')).toBe('https://v.example/poster.jpg')
    expect(video.attributes('aria-label')).toBe('Episode 4')
    const source = w.get('source')
    expect(source.attributes('src')).toBe('https://v.example/ep.mp4')
    expect(source.attributes('type')).toBe('video/mp4')
  })

  it('shows plain copy when the file can’t be played', async () => {
    const w = mount(FileVideoPlayer, { props })
    expect(w.find('[role="alert"]').exists()).toBe(false)
    await w.get('source').trigger('error')
    expect(w.get('[role="alert"]').text()).toContain('couldn’t be played')
  })
})
