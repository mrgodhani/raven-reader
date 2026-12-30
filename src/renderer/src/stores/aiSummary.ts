import { defineStore } from 'pinia'
import { reactive, watch } from 'vue'
import { MIN_SUMMARY_TEXT, articleText, summaryOffer } from '@shared/ai/articleText'
import { parseSummaryMeta, type SummaryMeta, type SummaryText } from '@shared/ai/summary'
import { parseSummary, type SummaryTree } from '@shared/ai/summaryFormat'
import type { AiProvider } from '@shared/ai/types'
import type { CodedError, ErrorCode } from '@shared/errors'
import type { Article } from '@shared/types'
import { createAiRuns, isRunning, type AiRunEvent } from '@/lib/aiRuns'
import { bridge } from '@/lib/bridge/port'
import { useAiStore } from './ai'
import { useFullArticleStore } from './fullArticle'

export type SummaryPhase =
  'idle' | 'fetching' | 'loading' | 'streaming' | 'done' | 'stopped' | 'short' | 'error'

export interface SummaryState {
  phase: SummaryPhase
  /** The model's raw text so far; the screen shows it only through `treeFor`. */
  output: string
  /** What the run read and who wrote it; null until main says (and while fetching or short). */
  meta: SummaryMeta | null
  truncated: boolean
  createdAt: string | null
  error: CodedError | null
}

/**
 * A state for the development preview (`?summary=`): any phase but idle, plus `truncated` (done,
 * with the out-of-room line), `trimmed` (done from the full article, first part only), `hidden`
 * (done but hidden this session) and `{ error }` for an error with a given code (`error` alone is
 * `ai-overloaded`).
 */
export type SummaryPreviewState =
  | Exclude<SummaryPhase, 'idle'>
  | 'truncated'
  | 'trimmed'
  | 'hidden'
  | { error: Exclude<ErrorCode, 'http'> }

const idleState = (): SummaryState => ({
  phase: 'idle',
  output: '',
  meta: null,
  truncated: false,
  createdAt: null,
  error: null
})

const IDLE: SummaryState = Object.freeze(idleState()) as SummaryState

/**
 * Article summaries, one state per article id. A run belongs to its article, not to what is on
 * screen, so it keeps going when the reader opens another article, and each event reaches only the
 * article its job was started for.
 *
 * Session-only: which summaries the reader hid, and which articles' saved summaries were read.
 */
export const useAiSummaryStore = defineStore('aiSummary', () => {
  const ai = useAiStore()
  const fullArticle = useFullArticleStore()
  const states = reactive(new Map<string, SummaryState>())
  /** Summaries the reader hid with the toolbar button this session. */
  const hidden = reactive(new Set<string>())
  /** Articles whose saved summary was read (or written by a run) this session. */
  const loaded = new Set<string>()
  const runs = createAiRuns(ai)

  const stateFor = (id: string): SummaryState => states.get(id) ?? IDLE
  const visible = (id: string): boolean => stateFor(id).phase !== 'idle' && !hidden.has(id)

  /** A fresh state for `id` in `phase`, replacing whatever it had. */
  function reset(id: string, phase: SummaryPhase): SummaryState {
    const state: SummaryState = reactive({ ...idleState(), phase })
    states.set(id, state)
    return state
  }

  function close(id: string): void {
    states.delete(id)
    hidden.delete(id)
  }

  function onEvent(id: string, state: SummaryState, event: AiRunEvent): void {
    if (event.type === 'meta') {
      const meta = parseSummaryMeta(event.meta)
      if (meta) state.meta = meta
    } else if (event.type === 'delta') {
      state.output += event.text
      state.phase = 'streaming'
    } else if (event.type === 'done') {
      state.phase = 'done'
      state.truncated = event.truncated === true
      state.createdAt = new Date().toISOString()
      // Main saved it: what a read would return is on screen already.
      loaded.add(id)
    } else {
      state.phase = 'error'
      state.error = event.error
      // Nothing new was saved: a later read gets the saved summary, if any, back.
      loaded.delete(id)
    }
  }

  async function begin(id: string, text: SummaryText): Promise<void> {
    const state = reset(id, 'loading')
    const args = { articleId: id, text, language: ai.jobLanguage() }
    await runs.begin(id, { kind: 'summary', args }, (event) => onEvent(id, state, event))
  }

  /**
   * Whether the text on screen can be summarised: `ready`, `needs-full` when the full article must
   * be fetched first, or null when there is nothing to offer.
   */
  const offer = (article: Article): ReturnType<typeof summaryOffer> =>
    summaryOffer(article, fullArticle.shown(article).html, fullArticle.canFetch(article))

  async function fetchThenBegin(article: Article): Promise<void> {
    const id = article.id
    const state = reset(id, 'fetching')
    await fullArticle.request(article)
    // Stopped, or pressed again, while the page was fetched: nobody waits for this one.
    if (states.get(id) !== state) return
    if (fullArticle.errorFor(id)) {
      // Full article's own error shows in the body, with its own recovery.
      close(id)
      return
    }
    if (fullArticle.stateFor(id) === 'nothing-more') {
      // The feed's text was too short to summarise, and the page has no more.
      reset(id, 'short')
      return
    }
    const html = fullArticle.fullHtmlFor(article)
    if (html === undefined) {
      close(id)
      return
    }
    if (articleText(html).length < MIN_SUMMARY_TEXT) {
      reset(id, 'short')
      return
    }
    await begin(id, 'full')
  }

  /**
   * The toolbar button. With a summary in any state, hides or shows it for the session (a running
   * one keeps running). Otherwise starts one from the shown text, fetching the full article first
   * when the shown text is too short and it can be fetched.
   */
  function press(article: Article): void {
    const id = article.id
    if (stateFor(id).phase !== 'idle') {
      if (hidden.has(id)) hidden.delete(id)
      else hidden.add(id)
      return
    }
    const offered = offer(article)
    if (offered === null) return
    hidden.delete(id)
    if (offered === 'ready') void begin(id, fullArticle.shown(article).text)
    else void fetchThenBegin(article)
  }

  /**
   * Summarise again: a new run from the text shown now, in place of what is on screen. The saved
   * summary stays in the database until the new one completes. Ignored while one is running or
   * fetching, and when the shown text is too short.
   */
  function again(article: Article): void {
    const id = article.id
    if (isRunning(stateFor(id).phase)) return
    if (offer(article) !== 'ready') return
    hidden.delete(id)
    void begin(id, fullArticle.shown(article).text)
  }

  function stop(id: string): void {
    const state = states.get(id)
    if (!state) return
    if (state.phase === 'fetching') {
      // Full article has no cancel: its fetch lands as usual, and the summary waits for nothing.
      close(id)
      return
    }
    if (!isRunning(state.phase)) return
    runs.stop(id)
    state.phase = 'stopped'
    loaded.delete(id)
  }

  watch(
    () => ai.interrupted,
    () => [...states.keys()].forEach(stop),
    { flush: 'sync' }
  )

  /**
   * Reads the article's saved summary, once per session and only while AI is ready: a local read,
   * no provider call. It fills only an idle state, so a running, stopped or failed run on screen is
   * never replaced; a regeneration that was stopped or failed shows its saved summary again after a
   * restart.
   */
  async function load(id: string): Promise<void> {
    if (!ai.ready || loaded.has(id) || stateFor(id).phase !== 'idle') return
    loaded.add(id)
    let record
    try {
      record = await bridge().ai.summaryFor(id)
    } catch (error) {
      // Counts as none for now; the next open asks again.
      console.error(error)
      loaded.delete(id)
      return
    }
    if (!record || stateFor(id).phase !== 'idle') return
    const state = reset(id, 'done')
    state.output = record.output
    state.meta = {
      text: record.text,
      trimmed: record.trimmed,
      provider: record.provider,
      model: record.model,
      language: record.language
    }
    state.truncated = record.truncated
    state.createdAt = record.createdAt
  }

  function treeFor(id: string): SummaryTree {
    const { phase, output } = stateFor(id)
    return parseSummary(output, {
      final: phase === 'done' || phase === 'stopped' || phase === 'error'
    })
  }

  /**
   * Development preview only: sets an article's summary state with no bridge, job or fetch.
   * Sample model output is data, not interface copy. The model id comes from the caller (the dev
   * preview's demo list), so no model id is written here. Does nothing outside a development build.
   */
  function seedPreview(
    id: string,
    preview: SummaryPreviewState,
    model: { provider: AiProvider; id: string } = { provider: 'anthropic', id: 'demo-model' }
  ): void {
    if (!import.meta.env.DEV) return
    const previewMeta = (over: Partial<SummaryMeta> = {}): SummaryMeta => ({
      text: 'feed',
      trimmed: false,
      provider: model.provider,
      model: model.id,
      language: 'en',
      ...over
    })
    const sample =
      'The city will close three branch libraries next year to pay for one larger **central library**.\n\n' +
      '- The three branches close in March, and their staff move to the new building.\n' +
      '- The central library opens in **September** with longer hours.\n' +
      '- Residents asked for a mobile library, which the council will consider in spring.\n' +
      '- The plan saves about 1.2 million a year in running costs.\n'
    const partial =
      'The city will close three branch libraries next year.\n\n- The three branches clo'
    const createdAt = '2026-12-06T09:30:00.000Z'

    runs.stop(id)
    hidden.delete(id)
    loaded.add(id)
    const phase: SummaryPhase =
      typeof preview === 'object'
        ? 'error'
        : preview === 'truncated' || preview === 'trimmed' || preview === 'hidden'
          ? 'done'
          : preview
    const state = reset(id, phase)
    if (phase === 'fetching' || phase === 'short') return
    state.meta = previewMeta(preview === 'trimmed' ? { text: 'full', trimmed: true } : {})
    if (phase === 'streaming' || phase === 'stopped') state.output = partial
    if (phase === 'done') {
      state.output = sample
      state.createdAt = createdAt
      state.truncated = preview === 'truncated'
    }
    if (phase === 'error') {
      state.error = { code: typeof preview === 'object' ? preview.error : 'ai-overloaded' }
    }
    if (preview === 'hidden') hidden.add(id)
  }

  return { stateFor, visible, treeFor, load, offer, press, again, stop, seedPreview }
})
