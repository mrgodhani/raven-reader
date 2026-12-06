import { defineStore } from 'pinia'
import { reactive } from 'vue'
import {
  digestKey,
  parseDigestMeta,
  type DigestLanguage,
  type DigestRecord,
  type DigestRequest
} from '@shared/ai/digest'
import { cited, parseDigest, uncovered, type DigestTree } from '@shared/ai/digestFormat'
import type { AiJobEvent } from '@shared/ai/types'
import type { CodedError } from '@shared/errors'
import { isLocaleCode } from '@shared/i18n/locales'
import type { SourceView } from '@shared/types'
import { useI18n } from '@/composables/useI18n'
import { localDayRange } from '@/lib/time'
import { useAiStore } from './ai'
import { useLibraryStore } from './library'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

export type DigestPhase = 'idle' | 'loading' | 'streaming' | 'done' | 'stopped' | 'error' | 'empty'
export type DigestItems = DigestRecord['items']

export interface DigestState {
  phase: DigestPhase
  jobId: string | null
  request: DigestRequest | null
  text: string
  items: DigestItems
  sent: number
  total: number
  newer: number
  provider: DigestRecord['provider'] | null
  model: string | null
  /** The language the briefing was written in; null until main says. */
  language: DigestLanguage | null
  createdAt: string | null
  truncated: boolean
  error: CodedError | null
}

const idleState = (request: DigestRequest | null = null): DigestState => ({
  phase: 'idle',
  jobId: null,
  request,
  text: '',
  items: [],
  sent: 0,
  total: 0,
  newer: 0,
  provider: null,
  model: null,
  language: null,
  createdAt: null,
  truncated: false,
  error: null
})

const IDLE: DigestState = Object.freeze(idleState()) as DigestState

/**
 * Catch-up briefings, one state per source. A running job belongs to its key, not to what is on
 * screen, so it keeps going when the reader opens another source or an article.
 */
export const useAiDigestStore = defineStore('aiDigest', () => {
  const ai = useAiStore()
  const library = useLibraryStore()
  const settings = useSettingsStore()
  const states = reactive(new Map<string, DigestState>())
  const jobs = new Map<string, string>() // jobId → key
  let subscribed = false

  function requestFor(source: SourceView): DigestRequest {
    const request: DigestRequest = { account: settings.state.account, source }
    if (source.kind === 'today') request.today = localDayRange(new Date())
    return request
  }

  const keyFor = (source: SourceView): string => digestKey(requestFor(source))
  const stateByKey = (key: string): DigestState => states.get(key) ?? IDLE
  const stateFor = (source: SourceView): DigestState => stateByKey(keyFor(source))

  function language(): DigestLanguage {
    if (ai.outputLanguage === 'article') return 'article'
    const code = useI18n().uiLocale.value
    return isLocaleCode(code) ? code : 'en'
  }

  function adopt(key: string, record: DigestRecord): void {
    const state = states.get(key)
    if (!state) return
    Object.assign(state, {
      phase: 'done',
      text: record.text,
      items: record.items,
      sent: record.sent,
      total: record.total,
      newer: record.newer,
      provider: record.provider,
      model: record.model,
      language: record.language,
      createdAt: record.createdAt,
      truncated: record.truncated,
      error: null
    } satisfies Partial<DigestState>)
    library.noteFlags(
      record.items
        .filter((item) => !item.missing)
        .map(({ id, read, favourite }) => ({ id, read, favourite }))
    )
  }

  /** The saved briefing for a request; a failed read counts as none. */
  async function saved(request: DigestRequest): Promise<DigestRecord | null> {
    try {
      return await ai.digestLatest(request)
    } catch {
      return null
    }
  }

  function onEvent(event: AiJobEvent): void {
    const key = jobs.get(event.jobId)
    if (key === undefined) return
    const state = states.get(key)
    if (!state || state.jobId !== event.jobId) return
    if (state.phase === 'stopped') return
    if (event.type === 'meta') {
      const meta = parseDigestMeta(event.meta)
      if (!meta) {
        state.phase = 'error'
        state.error = { code: 'check-failed' }
        void ai.cancel(event.jobId)
        return
      }
      state.items = meta.items.map((item) => ({
        ...item,
        read: false,
        favourite: false,
        missing: false
      }))
      state.sent = meta.sent
      state.total = meta.total
      state.provider = meta.provider
      state.model = meta.model
      state.language = meta.language
      state.text = ''
      state.phase = meta.items.length === 0 ? 'empty' : 'loading'
    } else if (event.type === 'delta') {
      if (state.phase === 'empty') return
      state.text += event.text
      state.phase = 'streaming'
    } else if (event.type === 'done') {
      if (state.phase === 'empty') return
      const request = state.request
      const truncated = event.truncated === true
      void (async () => {
        const record = request ? await saved(request) : null
        if (state.jobId !== event.jobId || state.phase === 'stopped') return
        if (record) adopt(key, record)
        else {
          state.phase = 'done'
          state.truncated = truncated
        }
      })()
    } else {
      state.phase = 'error'
      state.error = event.error
    }
  }

  function subscribe(): void {
    if (subscribed) return
    subscribed = true
    ai.onJob(onEvent)
  }

  async function build(request: DigestRequest, key: string): Promise<void> {
    subscribe()
    // Typed, not narrowed: Stop may change the phase while the start is awaited.
    const state: DigestState = reactive({ ...idleState(request), phase: 'loading' })
    states.set(key, state)
    let result: Awaited<ReturnType<typeof ai.start>>
    try {
      result = await ai.start({ kind: 'digest', args: { ...request, language: language() } })
    } catch {
      // The bridge itself broke: say so rather than loading forever.
      result = { ok: false, error: { code: 'check-failed' } }
    }
    if (states.get(key) !== state) return
    if (result.ok) {
      state.jobId = result.jobId
      jobs.set(result.jobId, key)
      // Stop came while the job was being started: it had no id to cancel until now.
      if (state.phase === 'stopped') void ai.cancel(result.jobId)
    } else if (state.phase !== 'stopped') {
      state.phase = 'error'
      state.error = result.error
    }
  }

  const running = (key: string): boolean => {
    const phase = stateByKey(key).phase
    return phase === 'loading' || phase === 'streaming'
  }

  /** Shows what the reader should see for a source: the running job, the saved briefing, or a new build. */
  function open(source: SourceView): Promise<string> {
    const request = requestFor(source)
    return openRequest(request, digestKey(request))
  }

  /**
   * Opens a source's briefing in the reading pane. The key is decided once, here, and the pane
   * keeps showing that briefing whatever the clock does next.
   */
  function show(source: SourceView): Promise<string> {
    const request = requestFor(source)
    const key = digestKey(request)
    useUiStore().openCatchUp(source, key)
    return openRequest(request, key)
  }

  async function openRequest(request: DigestRequest, key: string): Promise<string> {
    if (running(key)) return key
    const current = states.get(key)
    if (current && (current.phase === 'stopped' || current.phase === 'error')) states.delete(key)
    if (stateByKey(key).phase === 'done') {
      // Already on hand: refresh what can change (newer unread, removed articles), no request.
      const fresh = await saved(request)
      if (fresh && stateByKey(key).phase === 'done') adopt(key, fresh)
      return key
    }
    const record = await saved(request)
    if (running(key)) return key
    if (record) {
      const state = reactive(idleState(request))
      states.set(key, state)
      adopt(key, record)
      return key
    }
    await build(request, key)
    return key
  }

  /**
   * A new briefing in place of the one held under `key`, even a saved one, built from that
   * briefing's own request: the same source, and for Today the same day.
   */
  async function again(key: string): Promise<string> {
    const request = states.get(key)?.request
    if (!request || running(key)) return key
    await build(request, key)
    return key
  }

  function stop(key: string): void {
    const state = states.get(key)
    if (!state || !running(key)) return
    state.phase = 'stopped'
    if (state.jobId) void ai.cancel(state.jobId)
  }

  /** The reader left the briefing: a stopped or failed one is dropped, a finished one stays. */
  function release(key: string): void {
    const state = states.get(key)
    if (state && (state.phase === 'stopped' || state.phase === 'error')) states.delete(key)
  }

  function treeFor(key: string): DigestTree {
    const state = stateByKey(key)
    return parseDigest(state.text, state.items.length, { complete: !running(key) })
  }

  function coveredUnreadIds(key: string): string[] {
    const items = stateByKey(key).items
    const ids: string[] = []
    for (const n of cited(treeFor(key))) {
      const item = items.find((i) => i.n === n)
      if (item && !item.missing && !library.stateFor(item.id).read) ids.push(item.id)
    }
    return ids
  }

  function markCoveredRead(key: string): { count: number; undo: () => void } {
    const ids = coveredUnreadIds(key)
    library.setReadMany(ids, true)
    return { count: ids.length, undo: () => library.setReadMany(ids, false) }
  }

  function uncoveredItems(key: string): DigestItems {
    const items = stateByKey(key).items
    return uncovered(treeFor(key), items.length).flatMap((n) => items.filter((i) => i.n === n))
  }

  return {
    requestFor,
    keyFor,
    stateFor,
    stateByKey,
    open,
    show,
    again,
    stop,
    release,
    treeFor,
    coveredUnreadIds,
    markCoveredRead,
    uncoveredItems
  }
})
