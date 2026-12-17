// The narration ("Listen") contracts, shared by the main process, the preload bridge and the
// renderer: limits, the speaking providers' facts, argument validation and the text splitter.
import type { CodedError } from '../errors'
import { parseArticleId } from './summary'
import type { AiProvider } from './types'

/** The most characters of one article that are read aloud. */
export const NARRATION_MAX_CHARS = 10_000
/** The first piece is short so sound starts sooner. */
export const FIRST_CHUNK_CHARS = 400
export const NARRATION_SPEEDS = [1, 1.25, 1.5, 2] as const

export interface SpeechFacts {
  /** The speech model: one row per speaking provider. */
  model: string
  voices: readonly string[]
  defaultVoice: string
  /** The longest piece sent in one request. */
  maxChunkChars: number
}

export const SPEECH_FACTS: Partial<Record<AiProvider, SpeechFacts>> = {
  gemini: {
    model: 'gemini-3.8-flash-tts',
    voices: [
      'Zephyr',
      'Puck',
      'Charon',
      'Kore',
      'Fenrir',
      'Leda',
      'Orus',
      'Aoede',
      'Callirrhoe',
      'Autonoe',
      'Enceladus',
      'Iapetus',
      'Umbriel',
      'Algieba',
      'Despina',
      'Erinome',
      'Algenib',
      'Rasalgethi',
      'Laomedeia',
      'Achernar',
      'Alnilam',
      'Schedar',
      'Gacrux',
      'Pulcherrima',
      'Achird',
      'Zubenelgenubi',
      'Vindemiatrix',
      'Sadachbia',
      'Sadaltager',
      'Sulafat'
    ],
    defaultVoice: 'Kore',
    maxChunkChars: 1500
  }
}

export const canSpeak = (p: AiProvider | null): p is AiProvider =>
  p !== null && Object.hasOwn(SPEECH_FACTS, p)

export interface NarrationArgs {
  articleId: string
  text: 'feed' | 'full'
}

export interface NarrationPrefs {
  voice: Partial<Record<AiProvider, string>>
  speed: (typeof NARRATION_SPEEDS)[number]
}

/** Channel `narration:event`; every event carries the narration's id. */
export type NarrationEvent =
  | {
      id: string
      type: 'meta'
      provider: AiProvider
      model: string
      voice: string
      chunks: number
      truncated: boolean
    }
  /** `audio` is audio/wav, for every chunk. */
  | { id: string; type: 'chunk'; index: number; audio: Uint8Array; seconds: number }
  | { id: string; type: 'done' }
  | { id: string; type: 'error'; error: CodedError; index?: number }

/** Rebuilds the arguments from known fields; anything unusable gives null. */
export function parseNarrationArgs(value: unknown): NarrationArgs | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const o = value as Record<string, unknown>
  const articleId = parseArticleId(o.articleId)
  if (articleId === null) return null
  if (o.text !== 'feed' && o.text !== 'full') return null
  return { articleId, text: o.text }
}

const PARAGRAPH = /\n[ \t]*\n/g
// A mark followed by space, or a mark that needs no space after it (Japanese, Chinese, Arabic).
const SENTENCE = /[.!?]+["'”’)\]]*(?=\s)|[。！？؟…][」』”’)\]]*/g
const SPACE = /\s/g

/** The last place at or before `limit` (and after `min`) where `pattern` allows a cut, or -1. */
function lastCut(
  window: string,
  pattern: RegExp,
  limit: number,
  min: number,
  atEnd: boolean
): number {
  let best = -1
  for (const m of window.matchAll(pattern)) {
    const cut = atEnd ? m.index + m[0].length : m.index
    if (cut <= limit && cut > min) best = cut
  }
  return best
}

function cutPoint(rest: string, limit: number): number {
  const window = rest.slice(0, limit + 1)
  const patterns: [RegExp, boolean][] = [
    [PARAGRAPH, false],
    [SENTENCE, true],
    [SPACE, false]
  ]
  // Prefer a cut in the back half, so a piece isn't needlessly small; then take any cut.
  for (const min of [Math.floor(limit / 2), 0]) {
    for (const [pattern, atEnd] of patterns) {
      const cut = lastCut(window, pattern, limit, min, atEnd)
      if (cut > 0) return cut
    }
  }
  // No break at all: cut at the limit, not inside a surrogate pair.
  const code = rest.charCodeAt(limit - 1)
  return code >= 0xd800 && code <= 0xdbff && limit > 1 ? limit - 1 : limit
}

/**
 * Cuts text into pieces to speak: a short first piece of up to `firstChars`, then pieces of up
 * to `maxChars`. A cut is at a paragraph break if there is one, else a sentence end, else a
 * space; text with no break at all is cut at the limit. Pieces are trimmed and never empty.
 */
export function splitForSpeech(text: string, firstChars: number, maxChars: number): string[] {
  const pieces: string[] = []
  let rest = text.trim()
  let limit = Math.max(1, Math.floor(firstChars))
  const max = Math.max(1, Math.floor(maxChars))
  while (rest.length > limit) {
    const cut = cutPoint(rest, limit)
    const piece = rest.slice(0, cut).trim()
    if (piece) pieces.push(piece)
    rest = rest.slice(cut).trim()
    limit = max
  }
  if (rest) pieces.push(rest)
  return pieces
}
