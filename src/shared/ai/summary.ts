// The article-summary contracts, shared by the main process, the preload bridge and the renderer.
// Validators rebuild every value from known fields; anything unusable gives null.
import { isLocaleCode } from '../i18n/locales'
import type { AiOutputLanguage } from './language'
import { MAX_MODEL_ID_LENGTH, isAiProvider, type AiProvider } from './types'

export const SUMMARY_MAX_OUTPUT_TOKENS = 4_000
export const MAX_SUMMARY_TITLE = 300
export const MAX_SUMMARY_FEED_TITLE = 200
export const MAX_ARTICLE_ID = 500

export type SummaryText = 'feed' | 'full'

export interface SummaryArgs {
  articleId: string
  text: SummaryText
  language: AiOutputLanguage
}

export interface SummaryMeta {
  /** The column actually read. */
  text: SummaryText
  /** The ai-too-long retry cut the article. */
  trimmed: boolean
  provider: AiProvider
  model: string
  language: AiOutputLanguage
}

/** A completed summary as main saves it and `ai.summaryFor` returns it. */
export interface SummaryRecord extends SummaryMeta {
  articleId: string
  /** The model's raw text. */
  output: string
  truncated: boolean
  createdAt: string
}

/** What main reads for a run (main only). */
export interface SummarySource {
  title: string
  feedTitle: string
  contentHtml: string
  fullContentHtml: string | null
  hasMedia: boolean
}

type Obj = Record<string, unknown>

function asObject(value: unknown): Obj | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Obj)
    : null
}

function str(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length >= 1 && value.length <= max ? value : null
}

function parseText(value: unknown): SummaryText | null {
  return value === 'feed' || value === 'full' ? value : null
}

function parseLanguage(value: unknown): AiOutputLanguage | null {
  return value === 'article' || isLocaleCode(value) ? value : null
}

export function parseArticleId(value: unknown): string | null {
  return str(value, MAX_ARTICLE_ID)
}

export function parseSummaryArgs(value: unknown): SummaryArgs | null {
  const o = asObject(value)
  if (!o) return null
  const articleId = parseArticleId(o.articleId)
  const text = parseText(o.text)
  const language = parseLanguage(o.language)
  return articleId === null || text === null || language === null
    ? null
    : { articleId, text, language }
}

export function parseSummaryMeta(value: unknown): SummaryMeta | null {
  const o = asObject(value)
  if (!o) return null
  const text = parseText(o.text)
  const language = parseLanguage(o.language)
  const model = str(o.model, MAX_MODEL_ID_LENGTH)
  if (text === null || language === null || model === null) return null
  if (typeof o.trimmed !== 'boolean' || !isAiProvider(o.provider)) return null
  return { text, trimmed: o.trimmed, provider: o.provider, model, language }
}
