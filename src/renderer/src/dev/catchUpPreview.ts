// Development-only: opens a Catch-up briefing in any state from `?catchup=` (see preview.ts for the
// grammar), on a fake in-memory AI bridge. Nothing is stored, sent or saved.
import type { Pinia } from 'pinia'
import wellFormed from '@shared/ai/__fixtures__/digest/well-formed.txt?raw'
import type { DigestMeta, DigestRecord } from '@shared/ai/digest'
import { cited } from '@shared/ai/digestFormat'
import type { AiJobEvent } from '@shared/ai/types'
import { isErrorCode, type ErrorCode } from '@shared/errors'
import type { RavenApi, SourceView } from '@shared/types'
import { setBridge } from '@/lib/bridge/port'
import { useAiStore } from '@/stores/ai'
import { useAiDigestStore } from '@/stores/aiDigest'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'

export type CatchUpPreview =
  | 'loading'
  | 'streaming'
  | 'done'
  | 'stopped'
  | 'error'
  | 'truncated'
  | 'uncited'
  | 'stale'
  | 'nothing'

const STATES: readonly CatchUpPreview[] = [
  'loading',
  'streaming',
  'done',
  'stopped',
  'error',
  'truncated',
  'uncited',
  'stale',
  'nothing'
]

/** The briefing state a `?catchup=` value asks for, or null. */
export function parseCatchUpParam(search: string): CatchUpPreview | null {
  const value = new URLSearchParams(search).get('catchup')
  return STATES.find((s) => s === value) ?? null
}

/** The source a `?source=` value names (`all`, `today`, `favourites`, `folder:<id>`, `feed:<id>`), or null. */
export function parseCatchUpSource(search: string): SourceView | null {
  const value = new URLSearchParams(search).get('source')
  if (value === 'all' || value === 'today' || value === 'favourites') return { kind: value }
  const match = value ? /^(folder|feed):(.+)$/.exec(value) : null
  return match ? { kind: match[1] as 'folder' | 'feed', id: match[2] } : null
}

/** The error `?catchuperror=` names: an `ai-*` or `ollama-*` code, `check-failed` or `save-failed`; else `ai-overloaded`. */
export function parseCatchUpErrorParam(search: string): Exclude<ErrorCode, 'http'> {
  const value = new URLSearchParams(search).get('catchuperror')
  if (!isErrorCode(value) || value === 'http') return 'ai-overloaded'
  return /^(ai|ollama)-/.test(value) || value === 'check-failed' || value === 'save-failed'
    ? value
    : 'ai-overloaded'
}

/** Whether `?catchupback=1` asks to open the first cited article as a chip would. */
export function parseCatchUpBack(search: string): boolean {
  return new URLSearchParams(search).get('catchupback') === '1'
}

type Bridge = RavenApi['ai']
type EventBody<E = AiJobEvent> = E extends unknown ? Omit<E, 'jobId'> : never
export type CatchUpBridge = Bridge & { emit: (event: EventBody) => void }

const JOB_ID = 'preview-catchup'

/**
 * A bridge with a key and a model, whose `digestLatest` returns `record` (or none) and whose
 * `start` succeeds; `emit` sends a job event to whoever subscribed.
 */
export function previewCatchUpBridge(options: {
  model: string
  record: DigestRecord | null
}): CatchUpBridge {
  const listeners = new Set<(event: AiJobEvent) => void>()
  return {
    status: async () => ({
      enabled: true,
      provider: 'anthropic',
      model: options.model,
      hasKey: {
        anthropic: true,
        gemini: false,
        openai: false,
        openrouter: false,
        ollama: false,
        'ollama-cloud': false
      },
      keychain: 'ok'
    }),
    setPrefs: async () => undefined,
    saveKey: async () => ({ ok: true, models: [] }),
    removeKey: async () => undefined,
    listModels: async () => ({ ok: true, models: [] }),
    test: async () => ({ ok: true, ms: 1400 }),
    start: async () => ({ ok: true, jobId: JOB_ID }),
    cancel: async () => undefined,
    digestLatest: async () => options.record,
    summaryFor: async () => null,
    onJob: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    emit: (event) => {
      for (const listener of [...listeners]) listener({ jobId: JOB_ID, ...event } as AiJobEvent)
    }
  }
}

const HOUR = 3_600_000
const CITATIONS = /(\s*\[\d+\])+/g
const lineStart = (marker: string): number => wellFormed.indexOf(marker)

/** The first part of the briefing, ending part-way through a line. */
const PARTIAL = wellFormed.slice(0, lineStart('- Researchers') + 34)
/** The briefing cut part-way through its last topic. */
const CUT = wellFormed.slice(0, lineStart('- A private lander') + 28)
const UNCITED = wellFormed.replace(CITATIONS, '')

export async function applyCatchUpPreview(
  pinia: Pinia,
  search: string,
  model: string
): Promise<void> {
  const state = parseCatchUpParam(search)
  if (!state) return
  const ui = useUiStore(pinia)
  const settings = useSettingsStore(pinia)
  const library = useLibraryStore(pinia)
  const sourceParam = parseCatchUpSource(search)
  if (sourceParam) ui.selectSource(sourceParam)
  const source = ui.source

  // The table comes from the real library: the source's newest unread articles, numbered from 1.
  const request = { account: settings.state.account, source, unreadOnly: true, limit: 12 }
  let page = (await library.page(request)).items
  if (!page.length) page = (await library.page({ ...request, unreadOnly: false })).items
  const items = state === 'nothing' ? [] : page
  const n = items.length
  const table = items.map((a, i) => ({
    n: i + 1,
    id: a.id,
    feedId: a.feedId,
    title: a.title,
    publishedAt: a.publishedAt
  }))
  const meta: DigestMeta = {
    items: table,
    sent: n,
    total: n,
    language: 'en',
    provider: 'anthropic',
    model
  }

  let record: DigestRecord | null = null
  if (state === 'done' || state === 'truncated' || state === 'uncited' || state === 'stale') {
    const stale = state === 'stale'
    record = {
      ...meta,
      items: table.map((item) => ({
        ...item,
        read: false,
        favourite: false,
        missing: stale && item.n === 3
      })),
      text: state === 'truncated' ? CUT : state === 'uncited' ? UNCITED : wellFormed,
      total: stale ? n + 20 : n,
      newer: stale ? 3 : 0,
      truncated: state === 'truncated',
      createdAt: new Date(Date.now() - (stale ? 26 : 3) * HOUR).toISOString()
    }
  }

  settings.state.ai.enabled = true
  settings.state.ai.provider = 'anthropic'
  settings.state.ai.models.anthropic = model
  const bridge = previewCatchUpBridge({ model, record })
  // The override lasts the session; init again so the store, started earlier, talks to it.
  setBridge({ ai: bridge })
  await useAiStore(pinia).init()

  const digest = useAiDigestStore(pinia)
  const key = await digest.show(source)
  // The store has its job id once `show` returns, so the events can land now.
  if (!record) {
    bridge.emit({ type: 'meta', meta })
    if (state === 'streaming' || state === 'stopped' || state === 'error') {
      bridge.emit({ type: 'delta', text: PARTIAL })
    }
    if (state === 'stopped') digest.stop(key)
    if (state === 'error')
      bridge.emit({ type: 'error', error: { code: parseCatchUpErrorParam(search) } })
    if (state === 'nothing') bridge.emit({ type: 'done' })
  }

  if (parseCatchUpBack(search) && n > 0) {
    const [first] = [...cited(digest.treeFor(key))].sort((a, b) => a - b)
    const item = digest.stateByKey(key).items.find((i) => i.n === first && !i.missing)
    if (item) ui.openArticle(item.id, { fromCatchUp: true })
  }
}
