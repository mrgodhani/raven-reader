import { defineStore } from 'pinia'
import { reactive } from 'vue'
import type { SummaryText } from '@shared/ai/summary'
import type { CodedError, ErrorCode } from '@shared/errors'
import type { Article } from '@shared/types'
import { isSafeExternalUrl } from '@shared/url'
import { fetchFullArticle } from '@/lib/fullArticle'
import { useLibraryStore } from './library'

/** `nothing-more`: the page was read, and the feed's text already has all of it. */
export type FullArticleState = 'idle' | 'loading' | 'error' | 'nothing-more'

type Fetch = { state: 'loading' | 'nothing-more' } | { state: 'error'; error: CodedError }

/**
 * Full article: each article's fetch state, kept here rather than in a component so a fetch
 * survives the reader moving on. Everything is keyed by article id, and each request carries its
 * own article from start to finish, so a late answer can only ever land on the article it was
 * asked for.
 *
 * Session-only: which articles show their feed text instead of full text, and full text fetched
 * this session (which keeps showing even when it couldn't be saved).
 */
export const useFullArticleStore = defineStore('fullArticle', () => {
  const library = useLibraryStore()
  const fetches = reactive(new Map<string, Fetch>())
  const fetched = reactive(new Map<string, string>())
  /** Articles the reader switched back to feed text for this session. */
  const feedText = reactive(new Set<string>())
  const inFlight = new Map<string, Promise<void>>()

  const stateFor = (id: string): FullArticleState => fetches.get(id)?.state ?? 'idle'

  function errorFor(id: string): CodedError | undefined {
    const f = fetches.get(id)
    return f?.state === 'error' ? f.error : undefined
  }

  /** The article's full text, saved or fetched this session, if it has any. */
  const fullHtmlFor = (article: Article): string | undefined =>
    article.fullContentHtml ?? fetched.get(article.id)

  const showingFull = (article: Article): boolean =>
    fullHtmlFor(article) !== undefined && !feedText.has(article.id)

  /** The text on screen and its HTML: what the pane shows, Summarise reads and Listen speaks. */
  function shown(article: Article): { text: SummaryText; html: string } {
    const full = fullHtmlFor(article)
    return full !== undefined && showingFull(article)
      ? { text: 'full', html: full }
      : { text: 'feed', html: article.contentHtml }
  }

  /** Podcasts and videos have no article page to fetch; anything else needs a web address. */
  const canFetch = (article: Article): boolean => !article.media && isSafeExternalUrl(article.url)

  async function run(article: Article): Promise<void> {
    const id = article.id
    let result
    try {
      result = await fetchFullArticle(article)
    } catch (error) {
      console.error(error)
      result = { ok: false as const, error: { code: 'network' } as CodedError }
    }
    if (!result.ok) {
      fetches.set(id, { state: 'error', error: result.error })
      return
    }
    if (result.html === null) {
      fetches.set(id, { state: 'nothing-more' })
      return
    }
    fetched.set(id, result.html)
    // The object the request was made with: the open article if the reader is still on it, and
    // a copy nobody shows if they've moved on.
    article.fullContentHtml = result.html
    feedText.delete(id)
    fetches.delete(id)
    // A failed save has already shown the save notice; the fetched text stays for this session.
    await library.setFullContent(id, result.html)
  }

  /** Fetches the article's full text and saves it. Does nothing while a fetch is under way. */
  function request(article: Article): Promise<void> {
    const id = article.id
    const running = inFlight.get(id)
    if (running) return running
    if (fullHtmlFor(article) !== undefined) {
      feedText.delete(id)
      return Promise.resolve()
    }
    fetches.set(id, { state: 'loading' })
    const job = run(article).finally(() => inFlight.delete(id))
    inFlight.set(id, job)
    return job
  }

  /** Switches between full text and feed text with no fetch; with no full text yet, fetches it. */
  function toggle(article: Article): void {
    if (fullHtmlFor(article) === undefined) {
      void request(article)
      return
    }
    if (feedText.has(article.id)) feedText.delete(article.id)
    else feedText.add(article.id)
  }

  /**
   * Development preview only: sets an article's fetch state without a network call or a save.
   * `loading`, `nothing-more` and a coded error go in the fetch map; `{ html }` is full text for this session,
   * the same as a fetch that succeeded but couldn't be saved, and the article and library are
   * left alone. Does nothing outside a development build.
   */
  function seedPreview(
    id: string,
    state: 'loading' | 'nothing-more' | { code: Exclude<ErrorCode, 'http'> } | { html: string }
  ): void {
    if (!import.meta.env.DEV) return
    if (state === 'loading' || state === 'nothing-more') {
      fetches.set(id, { state })
      return
    }
    if ('code' in state) {
      fetches.set(id, { state: 'error', error: { code: state.code } as CodedError })
      return
    }
    fetches.delete(id)
    fetched.set(id, state.html)
    feedText.delete(id)
  }

  return {
    stateFor,
    errorFor,
    showingFull,
    fullHtmlFor,
    shown,
    canFetch,
    request,
    toggle,
    seedPreview
  }
})
