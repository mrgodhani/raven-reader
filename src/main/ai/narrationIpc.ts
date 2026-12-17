// The `narration` capability's handlers (declared in src/shared/bridge/capabilities.ts, registered
// with `registerCapability`), and the rebuild every narration event goes through before it is
// broadcast. Every argument from the renderer is checked and rebuilt from known fields, and every
// reply and event is rebuilt too, so only the contract's shapes cross the bridge: no key, no
// article text, no path. No Electron imports, so the handlers are tested in plain Node.
import { parseNarrationArgs, type NarrationEvent } from '../../shared/ai/narration'
import { isAiProvider, type AiResult } from '../../shared/ai/types'
import { isErrorCode, isHttpStatus, type CodedError } from '../../shared/errors'
import type { NarrationCache } from './narration/cache'
import type { NarrationService } from './narration/service'

const MAX_ID_LENGTH = 100
const MAX_MODEL_LENGTH = 200
const MAX_VOICE_LENGTH = 100
/** A WAV chunk comes from a reply capped at 16 MB of base64, so it is always well under this. */
const MAX_CHUNK_BYTES = 16 * 1024 * 1024

const CHECK_FAILED = { code: 'check-failed' } as const

/** What the handlers need of the cache. */
export type NarrationCacheInfo = Pick<NarrationCache, 'size' | 'clear'>

/**
 * One handler per declared `narration` call, each taking `unknown` arguments;
 * `registerCapability` holds it to `HandlersOf<typeof narration>`, so a missing, extra or
 * trusting handler fails typecheck.
 */
export interface NarrationHandlers {
  start(args: unknown): Promise<AiResult<{ id: string }>>
  cancel(id: unknown): Promise<void>
  cacheInfo(): Promise<{ bytes: number }>
  clearCache(): Promise<{ freed: number }>
}

const isId = (v: unknown): v is string =>
  typeof v === 'string' && v.length >= 1 && v.length <= MAX_ID_LENGTH

const isText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length >= 1 && v.length <= max

const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0

/** A byte count as a finite non-negative integer; anything else is 0. */
const bytes = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0

/** A coded error with only its code (and the status for `http`); anything else is check-failed. */
function plainError(v: unknown): CodedError {
  if (typeof v !== 'object' || v === null) return CHECK_FAILED
  const { code, status } = v as Record<string, unknown>
  if (!isErrorCode(code)) return CHECK_FAILED
  if (code === 'http') return isHttpStatus(status) ? { code, status } : CHECK_FAILED
  return { code }
}

/**
 * What a failure is logged as: a Node error code (`EACCES`) or the error's class name, never its
 * message, which for a file error names the path.
 */
function failureName(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,40}$/.test(code)) return code
    if (error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name)) return error.name
  }
  return 'unknown'
}

function failedEvent(id: string): NarrationEvent {
  return { id, type: 'error', error: { code: 'check-failed' } }
}

function rebuild(o: Record<string, unknown>, id: string): NarrationEvent {
  switch (o.type) {
    case 'meta': {
      const { provider, model, voice, chunks, truncated } = o
      if (
        !isAiProvider(provider) ||
        !isText(model, MAX_MODEL_LENGTH) ||
        !isText(voice, MAX_VOICE_LENGTH) ||
        !isCount(chunks) ||
        typeof truncated !== 'boolean'
      ) {
        return failedEvent(id)
      }
      return { id, type: 'meta', provider, model, voice, chunks, truncated }
    }
    case 'chunk': {
      const { index, audio, seconds } = o
      if (
        !isCount(index) ||
        !(audio instanceof Uint8Array) ||
        audio.byteLength > MAX_CHUNK_BYTES ||
        typeof seconds !== 'number' ||
        !Number.isFinite(seconds) ||
        seconds < 0
      ) {
        return failedEvent(id)
      }
      // A fresh copy of only the viewed bytes: no Buffer subclass, pool or extra property.
      const copy = new Uint8Array(audio.byteLength)
      copy.set(audio)
      return { id, type: 'chunk', index, audio: copy, seconds }
    }
    case 'done':
      return { id, type: 'done' }
    case 'error': {
      const out: Extract<NarrationEvent, { type: 'error' }> = {
        id,
        type: 'error',
        error: plainError(o.error)
      }
      if (isCount(o.index)) out.index = o.index
      return out
    }
    default:
      return failedEvent(id)
  }
}

/**
 * Rebuilds a narration event from its known fields, so nothing else rides along to the renderer.
 * Anything unusable becomes a `check-failed` error event (with an empty id when the id itself is
 * unusable, which the renderer ignores as unknown). Never throws.
 */
export function plainNarrationEvent(event: NarrationEvent): NarrationEvent {
  try {
    const value: unknown = event
    if (typeof value !== 'object' || value === null) return failedEvent('')
    const o = value as Record<string, unknown>
    const id = o.id
    if (!isId(id)) return failedEvent('')
    return rebuild(o, id)
  } catch {
    // A field that throws when read: nothing of it is kept.
    return failedEvent('')
  }
}

export function createNarrationHandlers(
  service: NarrationService,
  cache: NarrationCacheInfo
): NarrationHandlers {
  /** Runs a cache call; a failure is logged by its code alone and answered with 0. */
  async function count(what: string, run: () => Promise<number>): Promise<number> {
    try {
      return bytes(await run())
    } catch (error) {
      console.warn(`Couldn’t ${what} the narration cache:`, failureName(error))
      return 0
    }
  }

  return {
    async start(args) {
      const clean = parseNarrationArgs(args)
      if (clean === null) return { ok: false, error: CHECK_FAILED }
      let started: AiResult<{ id: string }>
      try {
        started = service.start(clean)
      } catch (error) {
        console.warn('Couldn’t start a narration:', failureName(error))
        return { ok: false, error: CHECK_FAILED }
      }
      if (!started.ok) return { ok: false, error: plainError(started.error) }
      return isId(started.id) ? { ok: true, id: started.id } : { ok: false, error: CHECK_FAILED }
    },

    async cancel(id) {
      if (isId(id)) service.cancel(id)
    },

    async cacheInfo() {
      return { bytes: await count('measure', () => cache.size()) }
    },

    async clearCache() {
      return { freed: await count('clear', () => cache.clear()) }
    }
  }
}
