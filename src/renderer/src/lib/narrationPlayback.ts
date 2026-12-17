// Plays a narration's WAV chunks as one recording, over two <audio> elements in turn: the chunk
// playing in one, the next one preloaded in the other, swapped inside the `ended` handler with
// no await between, so the gap at a chunk boundary is as short as the element allows.
// `<audio>` rather than Web Audio because `playbackRate` with `preservesPitch` keeps the voice's
// pitch at 1.25x to 2x, which an AudioBufferSourceNode would not.
//
// Each element holds at most one object URL, made from the chunk's Blob when the chunk is loaded
// into it and revoked when the chunk ends, when another chunk replaces it, or on dispose. The
// Blobs stay until dispose, so a seek back into a finished chunk makes a fresh URL from its Blob.

/** What the sequencer needs of an audio element; a real `HTMLAudioElement` fits. */
export interface AudioLike {
  src: string
  currentTime: number
  playbackRate: number
  defaultPlaybackRate?: number
  preservesPitch?: boolean
  play(): Promise<void> | void
  pause(): void
  removeAttribute?(name: string): void
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

export interface NarrationPlaybackOptions {
  /** A new audio element; two are made, at once. Defaults to `new Audio()`. */
  createAudio?: () => AudioLike
  /** Defaults to `URL.createObjectURL`. */
  makeUrl?: (blob: Blob) => string
  /** Defaults to `URL.revokeObjectURL`. */
  revokeUrl?: (url: string) => void
  /** The playback rate to start at (1 by default). */
  rate?: number
  /** Something the reader can see changed: position, buffering, ended, paused, known length. */
  onChange?: () => void
  /**
   * The element refused to play (a rejected `play()`, such as `NotAllowedError`, or a media
   * error). Playback is paused when this is called; it is never thrown.
   */
  onPlayError?: (error: unknown) => void
}

export interface NarrationPlayback {
  /** Seconds from the start of the whole narration, across chunks. */
  readonly position: number
  /** The length of the chunks that have arrived in order from the first, in seconds. */
  readonly knownDuration: number
  /** How many chunks have arrived in order from the first. */
  readonly arrived: number
  /** A chunk has ended and the next hasn't arrived, and the narration isn't done. */
  readonly buffering: boolean
  /** Every chunk has played and `markDone` was called. */
  readonly ended: boolean
  /** Paused by the reader, refused by the element, or ended. False while waiting to start. */
  readonly paused: boolean
  /** `markDone` was called: no more chunks will come. */
  readonly done: boolean
  /** Adds a chunk (audio/wav bytes). Chunk 0 plays at once unless paused; a repeat is ignored. */
  enqueue(index: number, audio: Uint8Array, seconds: number): void
  /** No more chunks will come. */
  markDone(): void
  pause(): void
  /** Plays on; after the end, plays again from the start. */
  resume(): void
  /** Moves to `seconds` from the start of the narration; past the audio so far, to its end. */
  seek(seconds: number): void
  /** Moves by `delta` seconds (such as ±15), across chunk boundaries. */
  skip(delta: number): void
  setRate(rate: number): void
  /** Pauses, removes every listener, revokes every URL and drops every reference. Re-callable. */
  dispose(): void
}

interface Chunk {
  blob: Blob
  seconds: number
}

interface Slot {
  audio: AudioLike
  /** The chunk loaded in this element, or null. */
  chunk: number | null
  url: string | null
  listeners: [string, () => void][]
}

type PitchKeeping = AudioLike & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean }

function keepPitch(audio: AudioLike): void {
  const a = audio as PitchKeeping
  a.preservesPitch = true
  if ('webkitPreservesPitch' in a) a.webkitPreservesPitch = true
  if ('mozPreservesPitch' in a) a.mozPreservesPitch = true
}

function applyRate(audio: AudioLike, rate: number): void {
  // Loading a source resets playbackRate to defaultPlaybackRate, so both are set.
  audio.defaultPlaybackRate = rate
  audio.playbackRate = rate
}

const isAbort = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'

export function createNarrationPlayback(options: NarrationPlaybackOptions = {}): NarrationPlayback {
  const createAudio = options.createAudio ?? ((): AudioLike => new Audio())
  const makeUrl = options.makeUrl ?? ((blob: Blob): string => URL.createObjectURL(blob))
  const revokeUrl = options.revokeUrl ?? ((url: string): void => URL.revokeObjectURL(url))
  const { onChange, onPlayError } = options

  let chunks: (Chunk | undefined)[] = []
  let arrived = 0
  /** The chunk playing, or the one being waited for. */
  let current = 0
  /** Which slot holds (or will hold) the current chunk. */
  let active = 0
  let paused = false
  let done = false
  let ended = false
  let disposed = false
  let rate = options.rate ?? 1
  let slots: Slot[] = []

  const notify = (): void => {
    if (!disposed) onChange?.()
  }

  const startOf = (index: number): number => {
    let sum = 0
    for (let i = 0; i < index && i < arrived; i++) sum += chunks[i]!.seconds
    return sum
  }

  /** Empties an element: stops it and revokes its URL. */
  function release(slot: Slot): void {
    if (slot.url !== null) {
      revokeUrl(slot.url)
      slot.url = null
    }
    if (slot.chunk !== null) {
      slot.audio.pause()
      slot.audio.removeAttribute?.('src')
      slot.chunk = null
    }
  }

  function load(slot: Slot, index: number): void {
    release(slot)
    const url = makeUrl(chunks[index]!.blob)
    slot.url = url
    slot.chunk = index
    slot.audio.src = url
    applyRate(slot.audio, rate)
    keepPitch(slot.audio)
    slot.audio.currentTime = 0
  }

  function failed(error: unknown): void {
    if (disposed || isAbort(error)) return
    paused = true
    slots[active]?.audio.pause()
    notify()
    onPlayError?.(error)
  }

  function play(slot: Slot): void {
    let result: Promise<void> | void
    try {
      result = slot.audio.play()
    } catch (error) {
      failed(error)
      return
    }
    if (result && typeof result.then === 'function') {
      result.then(undefined, (error: unknown) => {
        // A refusal from an element that has since been swapped out or emptied is stale.
        if (slot === slots[active] && slot.chunk === current) failed(error)
      })
    }
  }

  /** Puts the next chunk in the other element, or empties it when that chunk isn't here. */
  function preloadNext(): void {
    const other = slots[1 - active]
    const next = current + 1
    if (other.chunk === next) return
    if (chunks[next]) load(other, next)
    else release(other)
  }

  /** Makes the current chunk ready in the active element if it has arrived, playing it unless paused. */
  function ensure(): void {
    if (!chunks[current]) return
    if (slots[active].chunk !== current) {
      if (slots[1 - active].chunk === current) active = 1 - active
      else load(slots[active], current)
      if (!paused) play(slots[active])
    }
    preloadNext()
  }

  function finish(): void {
    ended = true
    paused = true
    for (const slot of slots) release(slot)
  }

  function onEnded(index: number): void {
    if (disposed || index !== active || slots[active].chunk !== current) return
    release(slots[active])
    current += 1
    if (chunks[current]) ensure()
    else if (done) finish()
    notify()
  }

  function onMediaError(index: number): void {
    if (disposed || index !== active || slots[active].chunk === null) return
    failed(new Error('media-error'))
  }

  for (let i = 0; i < 2; i++) {
    const audio = createAudio()
    applyRate(audio, rate)
    keepPitch(audio)
    const slot: Slot = {
      audio,
      chunk: null,
      url: null,
      listeners: [
        ['ended', () => onEnded(i)],
        ['timeupdate', () => i === active && notify()],
        ['error', () => onMediaError(i)]
      ]
    }
    for (const [type, listener] of slot.listeners) audio.addEventListener(type, listener)
    slots.push(slot)
  }

  function seek(seconds: number): void {
    if (disposed) return
    const target = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
    ended = false
    const known = startOf(arrived)
    if (target >= known) {
      // Past the audio so far: wait at its end for the next chunk, or end if there is none.
      current = arrived
      if (done) finish()
      else {
        release(slots[active])
        preloadNext()
      }
      notify()
      return
    }
    let index = 0
    let start = 0
    while (index < arrived - 1 && start + chunks[index]!.seconds <= target) {
      start += chunks[index]!.seconds
      index++
    }
    const from = slots[active]
    if (from.chunk !== index) {
      from.audio.pause()
      if (slots[1 - active].chunk === index) active = 1 - active
      else load(from, index)
    }
    current = index
    slots[active].audio.currentTime = target - start
    if (!paused) play(slots[active])
    preloadNext()
    notify()
  }

  return {
    get position() {
      if (disposed) return 0
      if (ended) return startOf(arrived)
      const slot = slots[active]
      const chunk = chunks[current]
      const within =
        chunk && slot.chunk === current
          ? Math.min(Math.max(0, slot.audio.currentTime || 0), chunk.seconds)
          : 0
      return startOf(current) + within
    },
    get knownDuration() {
      return disposed ? 0 : startOf(arrived)
    },
    get arrived() {
      return disposed ? 0 : arrived
    },
    get buffering() {
      return !disposed && !ended && !done && current > 0 && !chunks[current]
    },
    get ended() {
      return ended
    },
    get paused() {
      return paused
    },
    get done() {
      return done
    },

    enqueue(index, audio, seconds) {
      if (disposed || !Number.isSafeInteger(index) || index < 0 || chunks[index]) return
      chunks[index] = {
        blob: new Blob([audio as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }),
        seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 0
      }
      while (chunks[arrived]) arrived++
      ensure()
      notify()
    },

    markDone() {
      if (disposed) return
      done = true
      if (!chunks[current]) finish()
      notify()
    },

    pause() {
      if (disposed) return
      paused = true
      slots[active].audio.pause()
      notify()
    },

    resume() {
      if (disposed) return
      paused = false
      if (ended) {
        seek(0)
        return
      }
      if (slots[active].chunk === current) play(slots[active])
      else ensure()
      notify()
    },

    seek,

    skip(delta) {
      if (disposed || !Number.isFinite(delta)) return
      seek(this.position + delta)
    },

    setRate(next) {
      if (disposed || !Number.isFinite(next) || next <= 0) return
      rate = next
      for (const slot of slots) applyRate(slot.audio, rate)
    },

    dispose() {
      if (disposed) return
      disposed = true
      for (const slot of slots) {
        release(slot)
        slot.audio.pause()
        for (const [type, listener] of slot.listeners) {
          slot.audio.removeEventListener(type, listener)
        }
      }
      slots = []
      chunks = []
    }
  }
}
