import { describe, expect, it, vi } from 'vitest'
import { createNarrationPlayback, type AudioLike } from './narrationPlayback'

/** A stand-in for an <audio> element: jsdom has no media playback. */
class FakeAudio implements AudioLike {
  src = ''
  currentTime = 0
  playbackRate = 1
  defaultPlaybackRate = 1
  preservesPitch = false
  webkitPreservesPitch = false
  paused = true
  plays = 0
  playResult: () => Promise<void> = () => Promise.resolve()
  private readonly listeners = new Map<string, Set<() => void>>()

  addEventListener(type: string, listener: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(listener)
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener)
  }
  listenerCount(): number {
    let n = 0
    for (const set of this.listeners.values()) n += set.size
    return n
  }
  play(): Promise<void> {
    this.paused = false
    this.plays++
    return this.playResult()
  }
  pause(): void {
    this.paused = true
  }
  removeAttribute(name: string): void {
    if (name === 'src') this.src = ''
  }
  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener()
  }
  /** Plays to the end of its chunk. */
  finish(): void {
    this.paused = true
    this.emit('ended')
  }
}

function setup(opts: { rate?: number } = {}) {
  const audios: FakeAudio[] = []
  const live = new Set<string>()
  let made = 0
  const revoked: string[] = []
  const blobs = new Map<string, Blob>()
  const onChange = vi.fn()
  const onPlayError = vi.fn()
  const playback = createNarrationPlayback({
    createAudio: () => {
      const a = new FakeAudio()
      audios.push(a)
      return a
    },
    makeUrl: (blob) => {
      const url = `blob:test/${++made}`
      live.add(url)
      blobs.set(url, blob)
      return url
    },
    revokeUrl: (url) => {
      if (!live.delete(url)) throw new Error(`revoked twice or unknown: ${url}`)
      revoked.push(url)
    },
    rate: opts.rate,
    onChange,
    onPlayError
  })
  /** The element whose source is the given chunk's current URL, if any. */
  const playing = (): FakeAudio | undefined => audios.find((a) => a.src !== '' && !a.paused)
  return {
    playback,
    audios,
    live,
    revoked,
    blobs,
    created: () => made,
    onChange,
    onPlayError,
    playing
  }
}

const bytes = (n = 4): Uint8Array => new Uint8Array(n).fill(1)
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('narration playback: sequencing', () => {
  it('makes two audio elements, with the rate set and pitch kept', () => {
    const { audios } = setup({ rate: 1.5 })
    expect(audios).toHaveLength(2)
    for (const a of audios) {
      expect(a.playbackRate).toBe(1.5)
      expect(a.defaultPlaybackRate).toBe(1.5)
      expect(a.preservesPitch).toBe(true)
      expect(a.webkitPreservesPitch).toBe(true)
    }
  })

  it('plays chunk 0 as soon as it arrives, as a WAV object URL', () => {
    const { playback, audios, blobs } = setup()
    playback.enqueue(0, bytes(), 3)
    const a = audios.find((x) => x.src !== '')!
    expect(a.plays).toBe(1)
    expect(blobs.get(a.src)?.type).toBe('audio/wav')
    expect(playback.knownDuration).toBe(3)
    expect(playback.paused).toBe(false)
  })

  it('preloads the next chunk in the other element and swaps on ended', () => {
    const { playback, audios, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.enqueue(1, bytes(), 2)
    const first = playing()!
    const second = audios.find((a) => a !== first)!
    expect(second.src).not.toBe('')
    expect(second.plays).toBe(0)
    first.finish()
    // No await: the swap happens inside the ended handler.
    expect(second.plays).toBe(1)
    expect(first.src).toBe('')
  })

  it('reports position across chunks', () => {
    const { playback, audios, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.enqueue(1, bytes(), 2)
    playing()!.currentTime = 1.5
    expect(playback.position).toBe(1.5)
    playing()!.finish()
    const second = playing()!
    second.currentTime = 0.5
    second.emit('timeupdate')
    expect(playback.position).toBe(3.5)
    expect(audios).toHaveLength(2)
  })

  it('calls onChange on timeupdate', () => {
    const { playback, playing, onChange } = setup()
    playback.enqueue(0, bytes(), 3)
    onChange.mockClear()
    playing()!.emit('timeupdate')
    expect(onChange).toHaveBeenCalled()
  })

  it('is buffering when a chunk ends before the next arrives, then plays it on arrival', () => {
    const { playback, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    expect(playback.buffering).toBe(false)
    playing()!.finish()
    expect(playback.buffering).toBe(true)
    expect(playback.position).toBe(3)
    playback.enqueue(1, bytes(), 2)
    expect(playback.buffering).toBe(false)
    expect(playing()).toBeDefined()
    expect(playback.position).toBe(3)
  })

  it('is not buffering before the first chunk', () => {
    const { playback } = setup()
    expect(playback.buffering).toBe(false)
    expect(playback.arrived).toBe(0)
  })

  it('ends once every chunk has played and done was signalled', () => {
    const { playback, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.enqueue(1, bytes(), 2)
    playback.markDone()
    expect(playback.done).toBe(true)
    playing()!.finish()
    expect(playback.ended).toBe(false)
    playing()!.finish()
    expect(playback.ended).toBe(true)
    expect(playback.paused).toBe(true)
    expect(playback.buffering).toBe(false)
    expect(playback.position).toBe(5)
  })

  it('ends when done arrives during the gap after the last chunk', () => {
    const { playback, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    playing()!.finish()
    expect(playback.buffering).toBe(true)
    playback.markDone()
    expect(playback.ended).toBe(true)
    expect(playback.buffering).toBe(false)
  })

  it('restarts from the top when resumed after the end', () => {
    const { playback, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.markDone()
    playing()!.finish()
    expect(playback.ended).toBe(true)
    playback.resume()
    expect(playback.ended).toBe(false)
    expect(playing()).toBeDefined()
    expect(playback.position).toBe(0)
  })

  it('ignores a chunk it already has and a bad index', () => {
    const { playback, created } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.enqueue(0, bytes(), 9)
    playback.enqueue(-1, bytes(), 9)
    playback.enqueue(1.5, bytes(), 9)
    expect(playback.knownDuration).toBe(3)
    expect(created()).toBe(1)
  })

  it('ignores an ended event from the element that is not playing', () => {
    const { playback, audios, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.enqueue(1, bytes(), 2)
    const first = playing()!
    const second = audios.find((a) => a !== first)!
    second.emit('ended')
    expect(first.paused).toBe(false)
    expect(playback.position).toBe(0)
  })
})

describe('narration playback: controls', () => {
  it('pauses and resumes the element that is playing', () => {
    const { playback, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    const a = playing()!
    playback.pause()
    expect(a.paused).toBe(true)
    expect(playback.paused).toBe(true)
    playback.resume()
    expect(a.paused).toBe(false)
    expect(playback.paused).toBe(false)
  })

  it('does not start a chunk that arrives while paused', () => {
    const { playback, audios } = setup()
    playback.pause()
    playback.enqueue(0, bytes(), 3)
    expect(audios.every((a) => a.plays === 0)).toBe(true)
    playback.resume()
    expect(audios.some((a) => a.plays === 1)).toBe(true)
  })

  it('seeks within the current chunk', () => {
    const { playback, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.seek(2)
    expect(playing()!.currentTime).toBe(2)
    expect(playback.position).toBe(2)
  })

  it('seeks into the preloaded chunk by swapping elements', () => {
    const { playback, audios, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.enqueue(1, bytes(), 2)
    const first = playing()!
    playback.seek(4)
    const second = audios.find((a) => a !== first)!
    expect(first.paused).toBe(true)
    expect(second.paused).toBe(false)
    expect(second.currentTime).toBe(1)
    expect(playback.position).toBe(4)
  })

  it('skips back 15 s across a chunk boundary, reloading the earlier chunk', () => {
    const { playback, playing, live } = setup()
    playback.enqueue(0, bytes(), 10)
    playback.enqueue(1, bytes(), 10)
    playback.enqueue(2, bytes(), 10)
    playing()!.finish()
    playing()!.finish()
    playing()!.currentTime = 2
    expect(playback.position).toBe(22)
    playback.skip(-15)
    expect(playback.position).toBe(7)
    expect(playing()!.currentTime).toBe(7)
    // Never more than the two elements' URLs alive.
    expect(live.size).toBeLessThanOrEqual(2)
  })

  it('skips forward 15 s across a chunk boundary', () => {
    const { playback, playing } = setup()
    playback.enqueue(0, bytes(), 10)
    playback.enqueue(1, bytes(), 10)
    playing()!.currentTime = 2
    playback.skip(15)
    expect(playback.position).toBe(17)
    expect(playing()!.currentTime).toBe(7)
  })

  it('clamps a skip back to the start', () => {
    const { playback, playing } = setup()
    playback.enqueue(0, bytes(), 10)
    playing()!.currentTime = 4
    playback.skip(-15)
    expect(playback.position).toBe(0)
  })

  it('a skip past the audio so far waits for the next chunk', () => {
    const { playback, playing } = setup()
    playback.enqueue(0, bytes(), 10)
    playing()!.currentTime = 4
    playback.skip(15)
    expect(playback.position).toBe(10)
    expect(playback.buffering).toBe(true)
    playback.enqueue(1, bytes(), 10)
    expect(playing()).toBeDefined()
    expect(playback.position).toBe(10)
  })

  it('a skip past the end of a finished narration ends it', () => {
    const { playback } = setup()
    playback.enqueue(0, bytes(), 10)
    playback.markDone()
    playback.skip(15)
    expect(playback.ended).toBe(true)
    expect(playback.position).toBe(10)
  })

  it('setRate changes both elements and keeps the rate on the next load', () => {
    const { playback, audios, playing } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.setRate(2)
    for (const a of audios) expect(a.playbackRate).toBe(2)
    playback.enqueue(1, bytes(), 3)
    playing()!.finish()
    expect(playing()!.playbackRate).toBe(2)
  })
})

describe('narration playback: errors', () => {
  it('reports a refused play() to onPlayError and pauses, without throwing', async () => {
    const { playback, audios, onPlayError } = setup()
    const refusal = Object.assign(new Error('not allowed'), { name: 'NotAllowedError' })
    for (const a of audios) a.playResult = () => Promise.reject(refusal)
    expect(() => playback.enqueue(0, bytes(), 3)).not.toThrow()
    await flush()
    expect(onPlayError).toHaveBeenCalledWith(refusal)
    expect(playback.paused).toBe(true)
  })

  it('ignores an AbortError from an interrupted play()', async () => {
    const { playback, audios, onPlayError } = setup()
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    for (const a of audios) a.playResult = () => Promise.reject(abort)
    playback.enqueue(0, bytes(), 3)
    await flush()
    expect(onPlayError).not.toHaveBeenCalled()
    expect(playback.paused).toBe(false)
  })

  it('reports a play() that throws', () => {
    const { playback, audios, onPlayError } = setup()
    for (const a of audios) {
      a.play = () => {
        throw new Error('broken')
      }
    }
    expect(() => playback.enqueue(0, bytes(), 3)).not.toThrow()
    expect(onPlayError).toHaveBeenCalled()
  })

  it('reports a media error on the playing element', () => {
    const { playback, playing, onPlayError } = setup()
    playback.enqueue(0, bytes(), 3)
    playing()!.emit('error')
    expect(onPlayError).toHaveBeenCalled()
    expect(playback.paused).toBe(true)
  })
})

describe('narration playback: object URLs', () => {
  it('revokes each URL when its chunk ends, and all of them once done', () => {
    const { playback, playing, live, created, revoked } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.enqueue(1, bytes(), 2)
    playback.enqueue(2, bytes(), 2)
    playback.markDone()
    const firstUrl = playing()!.src
    playing()!.finish()
    expect(revoked).toContain(firstUrl)
    playing()!.finish()
    playing()!.finish()
    expect(playback.ended).toBe(true)
    expect(live.size).toBe(0)
    expect(revoked).toHaveLength(created())
  })

  it('dispose pauses, drops listeners and revokes every URL', () => {
    const { playback, audios, live, created, revoked } = setup()
    playback.enqueue(0, bytes(), 3)
    playback.enqueue(1, bytes(), 2)
    expect(live.size).toBe(2)
    playback.dispose()
    expect(live.size).toBe(0)
    expect(revoked).toHaveLength(created())
    for (const a of audios) {
      expect(a.paused).toBe(true)
      expect(a.listenerCount()).toBe(0)
      expect(a.src).toBe('')
    }
  })

  it('dispose twice is safe, and nothing works afterwards', () => {
    const { playback, created, onChange } = setup()
    playback.dispose()
    playback.dispose()
    onChange.mockClear()
    playback.enqueue(0, bytes(), 3)
    playback.resume()
    playback.seek(1)
    expect(created()).toBe(0)
    expect(onChange).not.toHaveBeenCalled()
    expect(playback.position).toBe(0)
  })

  it('never leaks on rapid start and stop', () => {
    let made = 0
    let revokedCount = 0
    for (let i = 0; i < 20; i++) {
      const p = createNarrationPlayback({
        createAudio: () => new FakeAudio(),
        makeUrl: () => `blob:${++made}`,
        revokeUrl: () => void revokedCount++
      })
      p.enqueue(0, bytes(), 1)
      if (i % 2) p.enqueue(1, bytes(), 1)
      p.dispose()
    }
    expect(made).toBeGreaterThan(0)
    expect(revokedCount).toBe(made)
  })

  it('a refusal that lands after dispose is not reported', async () => {
    const { playback, audios, onPlayError } = setup()
    const refusal = Object.assign(new Error('not allowed'), { name: 'NotAllowedError' })
    for (const a of audios) a.playResult = () => Promise.reject(refusal)
    playback.enqueue(0, bytes(), 3)
    playback.dispose()
    await flush()
    expect(onPlayError).not.toHaveBeenCalled()
  })
})
