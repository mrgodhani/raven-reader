// Parsing feeds needs a DOM, which the main process doesn't have. A hidden, sandboxed window loads
// the renderer's own parser and answers over a narrow channel, so there is only one parser.
// This file is the part that needs no Electron: the lifecycle (open on first use, destroy after the
// run, replace a stuck worker) and the request/answer matching, both tested in plain Node.
import type { MediaKind } from '../../shared/types'
import type { ParsedFeedData } from '../../shared/refreshRun'

export interface WorkerResult {
  id: number
  result?: ParsedFeedData | null
  error?: string
}

/** One way to the worker: post a request, hear the answers, tear it down. */
export interface Channel {
  post(message: { id: number; text: string; url: string }): void
  onResult(listener: (result: WorkerResult) => void): void
  destroy(): void
}

export interface ParserTransport {
  parse(text: string, url: string): Promise<ParsedFeedData | null>
  destroy(): void
}

const KINDS: readonly MediaKind[] = ['article', 'podcast', 'video']

function isParsedFeed(value: unknown): value is ParsedFeedData {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.siteUrl === 'string' && KINDS.includes(v.kind as MediaKind) && Array.isArray(v.items)
  )
}

/** Turns a channel into parse calls, matching each answer to the request it belongs to. */
export function transportFor(channel: Channel): ParserTransport {
  let nextId = 1
  let closed = false
  const pending = new Map<
    number,
    { resolve: (v: ParsedFeedData | null) => void; reject: (e: Error) => void }
  >()

  channel.onResult((answer) => {
    const waiting = pending.get(answer.id)
    if (!waiting) return
    pending.delete(answer.id)
    if (answer.error !== undefined) return waiting.reject(new Error(answer.error))
    if (answer.result === null || answer.result === undefined) return waiting.resolve(null)
    if (!isParsedFeed(answer.result))
      return waiting.reject(new Error('Invalid answer from the parser'))
    waiting.resolve(answer.result)
  })

  return {
    parse(text, url) {
      if (closed) return Promise.reject(new Error('The parser is closed'))
      return new Promise((resolve, reject) => {
        const id = nextId++
        pending.set(id, { resolve, reject })
        channel.post({ id, text, url })
      })
    },
    destroy() {
      closed = true
      for (const waiting of pending.values()) waiting.reject(new Error('The parser is closed'))
      pending.clear()
      channel.destroy()
    }
  }
}

export interface ParserSession {
  parse(text: string, url: string): Promise<ParsedFeedData | null>
  /** Destroys the worker if one is open. Safe to call twice; the next parse opens a new one. */
  close(): void
}

export function createParserSession(
  open: () => Promise<ParserTransport>,
  options: { timeoutMs?: number; maxChars?: number } = {}
): ParserSession {
  const { timeoutMs = 15_000, maxChars = 6 * 1024 * 1024 } = options
  let transport: Promise<ParserTransport> | null = null
  // The same transport once it has opened, so closing can destroy it at once.
  let ready: ParserTransport | null = null

  function reset(): void {
    const pending = transport
    const opened = ready
    transport = null
    ready = null
    if (opened) opened.destroy()
    // Still opening: destroy it as soon as it exists.
    else
      void pending?.then(
        (t) => t.destroy(),
        () => {}
      )
  }

  return {
    async parse(text, url) {
      if (text.length > maxChars) throw new Error('The feed is too large to parse')
      transport ??= open()
      const mine = transport
      let t: ParserTransport
      try {
        t = await mine
        // Closed while it was opening: don't remember a worker that is already gone.
        if (transport === mine) ready = t
      } catch (error) {
        if (transport === mine) transport = null
        throw error
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          // A worker that stopped answering is thrown away, not waited on.
          reset()
          reject(new Error('Parsing timed out'))
        }, timeoutMs)
      })
      try {
        return await Promise.race([t.parse(text, url), timeout])
      } finally {
        clearTimeout(timer)
      }
    },
    close: reset
  }
}
