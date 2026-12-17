import { defineStore } from 'pinia'
import { onScopeDispose, ref, watch } from 'vue'
import { articleText } from '@shared/ai/articleText'
import {
  NARRATION_SPEEDS,
  canSpeak,
  type NarrationArgs,
  type NarrationEvent,
  type NarrationPrefs
} from '@shared/ai/narration'
import type { AiProvider, AiResult } from '@shared/ai/types'
import type { CodedError } from '@shared/errors'
import type { Article } from '@shared/types'
import { bridge } from '@/lib/bridge/port'
import { createNarrationPlayback, type NarrationPlayback } from '@/lib/narrationPlayback'
import { useAiStore } from './ai'
import { useFullArticleStore } from './fullArticle'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

/**
 * `preparing` covers both the wait for the first chunk and a gap mid-article (see `buffering`);
 * `error` keeps the audio that arrived playable (see `playing`).
 */
export type NarrationPhase = 'idle' | 'preparing' | 'playing' | 'paused' | 'error'

/**
 * Whether the toolbar offers Listen for an article: `hidden` when AI isn't ready, for podcasts
 * and video, and when there is no text to read; `unsupported` when the provider can't speak (the
 * button stays, disabled); else `ready`.
 */
export type NarrationAvailability = 'hidden' | 'unsupported' | 'ready'

/** The dock states `?narrate=` can seed (the toolbar's `unsupported` needs no seed). */
export type NarrationPreviewState =
  'preparing' | 'playing' | 'paused' | 'buffering' | 'error' | 'truncated' | 'done'

export type NarrationSpeed = NarrationPrefs['speed']

/** Who voiced the narration, as main reported it. */
export interface NarrationMeta {
  provider: AiProvider
  model: string
  voice: string
}

const CHECK_FAILED: CodedError = { code: 'check-failed' }

/**
 * The Listen player's session: one narration at a time, owned here rather than by the article
 * view, so the dock under the scroller outlives a re-render. Events arrive on one subscription
 * per narration and reach it only while its id is the current one; anything else (an empty id,
 * an unknown one, the previous narration's) is ignored.
 *
 * A narration stops (cancelled in main, audio and object URLs released, the dock closed) on a
 * second press, `close`, another article, leaving the reader view, another source or account, AI
 * turned off or a provider that can't speak, and when the store is disposed.
 *
 * Retry starts the same narration again rather than resuming in main: main's per-chunk cache
 * makes the chunks already paid for free, and the chunks this session already holds are kept, so
 * the repeats are dropped and playback carries on from the chunk that failed.
 */
export const useNarrationStore = defineStore('narration', () => {
  const ai = useAiStore()
  const settings = useSettingsStore()
  const ui = useUiStore()
  const fullArticle = useFullArticleStore()

  const phase = ref<NarrationPhase>('idle')
  /** The article being read, or null. */
  const articleId = ref<string | null>(null)
  const error = ref<CodedError | null>(null)
  /** The chunk that failed, or null (also null when the start itself was refused). */
  const failedIndex = ref<number | null>(null)
  /** Main read only the first part of the article (the character cap). */
  const truncated = ref(false)
  const meta = ref<NarrationMeta | null>(null)
  /** How many chunks main will send, once it says. */
  const chunks = ref<number | null>(null)
  /** Seconds played from the start of the narration. */
  const position = ref(0)
  /** The length of the audio that has arrived; the whole length once `done`. */
  const duration = ref(0)
  /** A chunk ended before the next arrived; the phase shows `preparing` meanwhile. */
  const buffering = ref(false)
  /** Every chunk has arrived. */
  const done = ref(false)
  /** Every chunk has played; the phase is `paused` and play restarts from the top. */
  const ended = ref(false)
  /** The audio is meant to be running: what the play/pause glyph shows, in any phase. */
  const playing = ref(false)
  /** The dock is shown. */
  const open = ref(false)
  /** Set once the first chunk is here, for the dock's one polite "Audio ready" status. */
  const announceReady = ref(false)
  /** This session's speed: from the setting, stepped by `cycleSpeed` without saving it. */
  const speed = ref<NarrationSpeed>(settings.state.ai.narration.speed)

  let playback: NarrationPlayback | null = null
  let unsubscribe: (() => void) | null = null
  /** The running narration's id in main; null before the start answers and once it is over. */
  let currentId: string | null = null
  /** The start waiting for its answer; stop clears it, so a late answer is cancelled. */
  let owner: symbol | null = null
  let textMode: NarrationArgs['text'] = 'feed'

  /** The HTML on screen, the rule the article body and the toolbar use. */
  const shownHtml = (article: Article): string =>
    fullArticle.showingFull(article)
      ? (fullArticle.fullHtmlFor(article) ?? article.contentHtml)
      : article.contentHtml

  function available(article: Article): NarrationAvailability {
    if (!ai.ready || article.media) return 'hidden'
    if (articleText(shownHtml(article)) === '') return 'hidden'
    return canSpeak(ai.provider) ? 'ready' : 'unsupported'
  }

  const isOpenFor = (id: string): boolean => open.value && articleId.value === id

  /** Copies what the reader sees from the playback, and the phase it implies. */
  function sync(): void {
    const pb = playback
    if (!pb) return
    position.value = pb.position
    duration.value = pb.knownDuration
    done.value = pb.done
    ended.value = pb.ended
    playing.value = !pb.paused && !pb.ended
    buffering.value = pb.buffering && phase.value !== 'error'
    if (phase.value === 'idle' || phase.value === 'error') return
    if (pb.arrived === 0) phase.value = 'preparing'
    else if (pb.paused) phase.value = 'paused'
    else if (pb.buffering) phase.value = 'preparing'
    else phase.value = 'playing'
  }

  function cancelRun(id: string): void {
    bridge()
      .narration.cancel(id)
      .catch((e: unknown) => console.error(e))
  }

  function onEvent(event: NarrationEvent): void {
    const pb = playback
    if (!pb || currentId === null || typeof event !== 'object' || event === null) return
    if (event.id !== currentId) return
    if (event.type === 'meta') {
      meta.value = { provider: event.provider, model: event.model, voice: event.voice }
      truncated.value = event.truncated
      chunks.value = event.chunks
    } else if (event.type === 'chunk') {
      pb.enqueue(event.index, event.audio, event.seconds)
      if (pb.arrived > 0) announceReady.value = true
    } else if (event.type === 'done') {
      currentId = null
      pb.markDone()
    } else {
      currentId = null
      error.value = event.error
      failedIndex.value = event.index ?? pb.arrived
      phase.value = 'error'
    }
    sync()
  }

  function subscribe(): void {
    if (unsubscribe) return
    unsubscribe = bridge().narration.onEvent(onEvent)
  }

  async function begin(id: string): Promise<void> {
    const token = Symbol(id)
    owner = token
    let result: AiResult<{ id: string }>
    try {
      result = await bridge().narration.start({ articleId: id, text: textMode })
    } catch (e) {
      // The bridge itself broke: say so rather than preparing forever.
      console.error(e)
      result = { ok: false, error: CHECK_FAILED }
    }
    if (owner !== token) {
      // Stopped (or replaced) while starting: nobody is waiting for this one.
      if (result.ok) cancelRun(result.id)
      return
    }
    owner = null
    if (result.ok) {
      currentId = result.id
    } else {
      error.value = result.error
      failedIndex.value = null
      phase.value = 'error'
      sync()
    }
  }

  /** Cancels the narration, releases its audio and closes the dock. Safe to call any time. */
  function stop(): void {
    owner = null
    const id = currentId
    currentId = null
    if (id !== null) cancelRun(id)
    playback?.dispose()
    playback = null
    unsubscribe?.()
    unsubscribe = null
    phase.value = 'idle'
    articleId.value = null
    error.value = null
    failedIndex.value = null
    truncated.value = false
    meta.value = null
    chunks.value = null
    position.value = 0
    duration.value = 0
    buffering.value = false
    done.value = false
    ended.value = false
    playing.value = false
    open.value = false
    announceReady.value = false
    speed.value = settings.state.ai.narration.speed
  }

  /**
   * The Listen button: closes the dock when it is open for this article; otherwise stops any
   * narration and starts this one, with the dock open in `preparing` at once. Ignored unless
   * `available(article)` is `ready`.
   */
  function press(article: Article): void {
    if (isOpenFor(article.id)) {
      stop()
      return
    }
    stop()
    if (available(article) !== 'ready') return
    articleId.value = article.id
    textMode = fullArticle.showingFull(article) ? 'full' : 'feed'
    open.value = true
    phase.value = 'preparing'
    playback = createNarrationPlayback({
      rate: speed.value,
      onChange: sync,
      onPlayError: (e) => console.warn('Couldn’t play the narration audio:', e)
    })
    subscribe()
    void begin(article.id)
  }

  /**
   * After an error: starts the same narration again. The audio already here stays and keeps
   * playing; the chunks main sends again are dropped, so playback carries on from the failed one.
   */
  function retry(): void {
    if (phase.value !== 'error' || articleId.value === null || !playback) return
    error.value = null
    failedIndex.value = null
    phase.value = 'preparing'
    subscribe()
    sync()
    void begin(articleId.value)
  }

  function togglePlay(): void {
    const pb = playback
    if (!pb || pb.arrived === 0) return
    if (pb.paused) pb.resume()
    else pb.pause()
  }

  /** Moves by `delta` seconds (±15 from the dock), across chunks. */
  function skip(delta: number): void {
    playback?.skip(delta)
  }

  function seek(seconds: number): void {
    playback?.seek(seconds)
  }

  /** The next of 1, 1.25, 1.5 and 2, for this session only (the setting is not changed). */
  function cycleSpeed(): void {
    const speeds: readonly NarrationSpeed[] = NARRATION_SPEEDS
    speed.value = speeds[(speeds.indexOf(speed.value) + 1) % speeds.length]
    playback?.setRate(speed.value)
  }

  const close = (): void => stop()

  /**
   * Development preview only: shows the dock in a state for screenshots, with no network and no
   * audio element (so the buttons do nothing). The voiced-by facts are the caller's, the numbers
   * are sample data. Does nothing outside a development build.
   */
  function seedPreview(
    id: string,
    preview: NarrationPreviewState,
    voiced: NarrationMeta,
    failure: CodedError = { code: 'ai-rate-limit' }
  ): void {
    if (!import.meta.env.DEV) return
    stop()
    articleId.value = id
    open.value = true
    if (preview === 'preparing') {
      phase.value = 'preparing'
      return
    }
    meta.value = voiced
    chunks.value = 4
    position.value = 42
    duration.value = preview === 'done' ? 138 : 96
    truncated.value = preview === 'truncated'
    done.value = preview === 'done'
    announceReady.value = false
    phase.value = 'playing'
    playing.value = true
    if (preview === 'paused') {
      phase.value = 'paused'
      playing.value = false
    } else if (preview === 'buffering') {
      phase.value = 'preparing'
      buffering.value = true
    } else if (preview === 'error') {
      phase.value = 'error'
      error.value = failure
      failedIndex.value = 2
    }
  }

  watch(
    () => settings.state.ai.narration.speed,
    (next) => {
      speed.value = next
      playback?.setRate(next)
    }
  )
  watch(
    () => ui.selectedId,
    (id) => {
      if (open.value && id !== articleId.value) stop()
    }
  )
  watch(
    () => ui.view,
    (view) => {
      if (view !== 'reader') stop()
    }
  )
  watch(() => ui.source, stop, { deep: true })
  watch(() => settings.state.account, stop)
  watch(
    () => ai.ready && canSpeak(ai.provider),
    (canListen) => {
      if (!canListen) stop()
    }
  )
  onScopeDispose(stop)

  return {
    phase,
    articleId,
    error,
    failedIndex,
    truncated,
    meta,
    chunks,
    position,
    duration,
    buffering,
    done,
    ended,
    playing,
    open,
    announceReady,
    speed,
    available,
    isOpenFor,
    press,
    retry,
    togglePlay,
    skip,
    seek,
    cycleSpeed,
    close,
    seedPreview,
    stop
  }
})
