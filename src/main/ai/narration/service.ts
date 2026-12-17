// The narration ("Listen") service: reads one article aloud as a run of WAV chunks. It builds the
// text, cuts it, looks each piece up in the cache and synthesises the misses, a bounded two pieces
// ahead of the last one sent, and emits `meta`, then every chunk in order, then `done`. One
// narration at a time: a new start or a cancel aborts the running one, which then emits nothing.
// No Electron imports: the AI service, the cache, the article reader and the event sink are
// injected. No event carries a key, the article text or a piece of it: only numbers, names,
// codes and audio.
import { randomUUID } from 'node:crypto'
import {
  FIRST_CHUNK_CHARS,
  SPEECH_FACTS,
  canSpeak,
  parseNarrationArgs,
  splitForSpeech,
  type NarrationArgs,
  type NarrationEvent
} from '../../../shared/ai/narration'
import { narrationText } from '../../../shared/ai/narrationText'
import type { AiPrefs, AiProvider, AiResult } from '../../../shared/ai/types'
import { wavSeconds } from '../../../shared/ai/wav'
import type { CodedError } from '../../../shared/errors'
import type { AiService } from '../service'
import { narrationCacheKey, type NarrationCache } from './cache'

/** The article as narration needs it: the title and the HTML of the chosen text column. */
export interface NarrationArticle {
  title: string
  html: string
}

/**
 * Reads one article: `text` says which column, `feed` or `full` (the reader falls back to the
 * feed's text when the full text isn't saved). `null` when there is no such article.
 */
export type NarrationArticleReader = (
  articleId: string,
  text: NarrationArgs['text']
) => NarrationArticle | null | Promise<NarrationArticle | null>

export interface NarrationServiceDeps {
  ai: Pick<AiService, 'synthesize'>
  cache: NarrationCache
  article: NarrationArticleReader
  /** The live preferences, read once when a narration begins. */
  prefs: () => AiPrefs
  emit: (event: NarrationEvent) => void
  newId?: () => string
  log?: (message: string, error?: unknown) => void
}

export interface NarrationService {
  /** Returns the narration's id at once; its events follow, never before this returns. */
  start(args: unknown): AiResult<{ id: string }>
  /** Stops the narration with this id at once; it emits nothing more. Unknown ids are ignored. */
  cancel(id: string): void
  /** Stops whatever narration is running. */
  cancelAll(): void
}

/** How many pieces may be in progress past the last one sent. */
const AHEAD = 2

type Piece = { ok: true; audio: Uint8Array; seconds: number } | { ok: false; error: CodedError }

export function createNarrationService(deps: NarrationServiceDeps): NarrationService {
  const newId = deps.newId ?? randomUUID
  const log = deps.log ?? ((m, e) => console.warn(m, e))
  let current: { id: string; controller: AbortController } | null = null

  const isLive = (id: string): boolean => current !== null && current.id === id

  function stop(): void {
    const running = current
    current = null
    running?.controller.abort()
  }

  async function run(id: string, args: NarrationArgs, signal: AbortSignal): Promise<void> {
    const live = (): boolean => !signal.aborted && isLive(id)
    const send = (event: NarrationEvent): void => {
      if (!live()) return
      try {
        deps.emit(event)
      } catch (e) {
        log('narration: cannot send an event', e)
      }
    }
    // Ends the run: a final event, then nothing more from this narration.
    const finish = (event: NarrationEvent): void => {
      send(event)
      if (isLive(id)) stop()
    }

    // Later than the reply to `start`, so the caller knows the id before its first event.
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (!live()) return

    const prefs = deps.prefs()
    if (!prefs.enabled) return finish({ id, type: 'error', error: { code: 'ai-off' } })
    if (!prefs.provider) return finish({ id, type: 'error', error: { code: 'ai-no-key' } })
    const provider: AiProvider = prefs.provider
    const facts = canSpeak(provider) ? SPEECH_FACTS[provider] : undefined
    if (!facts) return finish({ id, type: 'error', error: { code: 'speech-unsupported' } })

    let article: NarrationArticle | null
    try {
      article = await deps.article(args.articleId, args.text)
    } catch (e) {
      log('narration: cannot read the article', e)
      article = null
    }
    if (!live()) return
    if (article === null) return finish({ id, type: 'error', error: { code: 'no-article' } })

    const built = narrationText(article.title, article.html)
    if (built === null) return finish({ id, type: 'error', error: { code: 'no-text' } })
    const pieces = splitForSpeech(built.text, FIRST_CHUNK_CHARS, facts.maxChunkChars)
    if (pieces.length === 0) return finish({ id, type: 'error', error: { code: 'no-text' } })

    const model = facts.model
    const chosen = prefs.narration.voice[provider]
    const voice =
      chosen !== undefined && facts.voices.includes(chosen) ? chosen : facts.defaultVoice

    send({
      id,
      type: 'meta',
      provider,
      model,
      voice,
      chunks: pieces.length,
      truncated: built.truncated
    })

    const store = (key: string, audio: Uint8Array): void => {
      try {
        deps.cache.put(key, audio).catch((e: unknown) => log('narration: cannot cache audio', e))
      } catch (e) {
        log('narration: cannot cache audio', e)
      }
    }

    // Never throws: every outcome is a Piece. A result after the abort is never looked at.
    async function piece(text: string): Promise<Piece> {
      const key = narrationCacheKey({ provider, model, voice, text })
      let cached: Uint8Array | null = null
      try {
        cached = await deps.cache.get(key)
      } catch (e) {
        log('narration: cannot read the cache', e)
      }
      if (cached) {
        const seconds = wavSeconds(cached)
        if (seconds !== null) return { ok: true, audio: new Uint8Array(cached), seconds }
      }
      if (signal.aborted) return { ok: false, error: { code: 'check-failed' } }

      let res: Awaited<ReturnType<AiService['synthesize']>>
      try {
        res = await deps.ai.synthesize({ text, voice, signal })
      } catch (e) {
        log('narration: speech request failed', e)
        return { ok: false, error: { code: 'check-failed' } }
      }
      if (!res.ok) return { ok: false, error: res.error }
      const audio = new Uint8Array(res.wav)
      const seconds = wavSeconds(audio)
      if (seconds === null) return { ok: false, error: { code: 'ai-empty' } }
      // Stored only under the voice and model it was made with.
      if (!signal.aborted && res.provider === provider && res.model === model) store(key, audio)
      return { ok: true, audio, seconds }
    }

    const pending: Promise<Piece>[] = []
    let sent = -1
    const fill = (): void => {
      while (pending.length < pieces.length && pending.length <= sent + AHEAD && live())
        pending.push(piece(pieces[pending.length]))
    }

    fill()
    for (let index = 0; index < pieces.length; index++) {
      const result = await pending[index]
      if (!live()) return
      if (!result.ok) return finish({ id, type: 'error', error: result.error, index })
      send({ id, type: 'chunk', index, audio: result.audio, seconds: result.seconds })
      sent = index
      fill()
    }
    finish({ id, type: 'done' })
  }

  return {
    start(value) {
      const args = parseNarrationArgs(value)
      if (args === null) return { ok: false, error: { code: 'check-failed' } }
      stop()
      const id = newId()
      const controller = new AbortController()
      current = { id, controller }
      run(id, args, controller.signal).catch((e: unknown) => {
        log('narration: failed', e)
        if (isLive(id)) {
          try {
            deps.emit({ id, type: 'error', error: { code: 'check-failed' } })
          } catch (err) {
            log('narration: cannot send an event', err)
          }
          stop()
        }
      })
      return { ok: true, id }
    },

    cancel(id) {
      if (current !== null && current.id === id) stop()
    },

    cancelAll() {
      stop()
    }
  }
}
