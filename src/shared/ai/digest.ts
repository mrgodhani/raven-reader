// The Catch-up digest contracts, shared by the main process, the preload bridge and the renderer.
// Validators rebuild every value from known fields; anything unusable gives null.
import { isLocaleCode } from '../i18n/locales'
import type { SourceView } from '../types'
import type { AiOutputLanguage } from './language'
import { MAX_MODEL_ID_LENGTH, isAiProvider, type AiProvider } from './types'

export const MAX_DIGEST_ITEMS = 100
export const DIGEST_BUDGET = 60_000 // characters of item text sent
export const MAX_DIGEST_TITLE = 300
export const DIGEST_MAX_OUTPUT_TOKENS = 8_000
export const MAX_SAVED_DIGESTS = 50
export const MAX_CHIPS_SHOWN = 6

const MAX_ID = 200
const MAX_ARTICLE_ID = 500
const MAX_DATE = 40

export type DigestLanguage = AiOutputLanguage

/** What the renderer asks for. `today` only for the Today source: the local day as UTC instants. */
export interface DigestRequest {
  account: string
  source: SourceView
  today?: { from: string; to: string }
}
export interface DigestArgs extends DigestRequest {
  language: DigestLanguage
}

/** One numbered item as Raven keeps it. Titles and ids come from the database, never the model. */
export interface DigestItem {
  n: number
  id: string
  feedId: string
  title: string
  publishedAt: string
}

export interface DigestMeta {
  items: DigestItem[]
  sent: number
  total: number
  language: DigestLanguage
  provider: AiProvider
  model: string
}

export interface DigestRecord extends Omit<DigestMeta, 'items'> {
  /** Each item with its current state; a missing item (no longer in the library) is unread and not a favourite. */
  items: Array<DigestItem & { read: boolean; favourite: boolean; missing: boolean }>
  text: string
  newer: number
  truncated: boolean
  createdAt: string
}

/** An unread article as main reads it for the prompt: never sent to the renderer. */
export interface DigestSource {
  id: string
  feedId: string
  feedTitle: string
  title: string
  publishedAt: string
  /** The stored plain-text excerpt (at most 280 characters). */
  summary: string
}

/** A completed briefing as main saves it. Holds no key, prompt or provider message. */
export interface SavedDigest {
  accountId: string
  text: string
  items: DigestItem[]
  provider: AiProvider
  model: string
  language: DigestLanguage
  sent: number
  total: number
  truncated: boolean
  createdAt: string
}

type Obj = Record<string, unknown>

function asObject(value: unknown): Obj | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Obj)
    : null
}

function str(value: unknown, max: number, min = 1): string | null {
  return typeof value === 'string' && value.length >= min && value.length <= max ? value : null
}

/** An id that is safe to join with NUL into a key. */
function keyPart(value: unknown): string | null {
  const s = str(value, MAX_ID)
  return s !== null && !s.includes('\u0000') ? s : null
}

function parseSource(value: unknown): SourceView | null {
  const o = asObject(value)
  if (!o) return null
  switch (o.kind) {
    case 'all':
    case 'today':
    case 'favourites':
      return { kind: o.kind }
    case 'folder':
    case 'feed': {
      const id = keyPart(o.id)
      return id === null ? null : { kind: o.kind, id }
    }
    default:
      return null
  }
}

function parseToday(value: unknown): { from: string; to: string } | null {
  const o = asObject(value)
  if (!o) return null
  const from = str(o.from, MAX_DATE)
  const to = str(o.to, MAX_DATE)
  if (from === null || to === null) return null
  const a = Date.parse(from)
  const b = Date.parse(to)
  if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) return null
  return { from, to }
}

export function parseDigestRequest(value: unknown): DigestRequest | null {
  const o = asObject(value)
  if (!o) return null
  const account = keyPart(o.account)
  const source = parseSource(o.source)
  if (account === null || source === null) return null
  if (source.kind !== 'today') return { account, source }
  const today = parseToday(o.today)
  return today === null ? null : { account, source, today }
}

function parseLanguage(value: unknown): DigestLanguage | null {
  return value === 'article' || isLocaleCode(value) ? value : null
}

export function parseDigestArgs(value: unknown): DigestArgs | null {
  const request = parseDigestRequest(value)
  const language = parseLanguage(asObject(value)?.language)
  return request === null || language === null ? null : { ...request, language }
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

function parseItem(value: unknown): DigestItem | null {
  const o = asObject(value)
  if (!o) return null
  const n = o.n
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return null
  const id = str(o.id, MAX_ARTICLE_ID)
  const feedId = str(o.feedId, MAX_ID)
  const title = str(o.title, MAX_DIGEST_TITLE, 0)
  const publishedAt = str(o.publishedAt, MAX_DATE, 0)
  if (id === null || feedId === null || title === null || publishedAt === null) return null
  return { n, id, feedId, title, publishedAt }
}

export function parseDigestMeta(value: unknown): DigestMeta | null {
  const o = asObject(value)
  if (!o || !Array.isArray(o.items) || o.items.length > MAX_DIGEST_ITEMS) return null
  const items: DigestItem[] = []
  for (const raw of o.items) {
    const item = parseItem(raw)
    if (item === null) return null
    items.push(item)
  }
  const sent = count(o.sent)
  const total = count(o.total)
  const language = parseLanguage(o.language)
  const model = str(o.model, MAX_MODEL_ID_LENGTH)
  if (sent === null || total === null || language === null || model === null) return null
  if (!isAiProvider(o.provider)) return null
  return { items, sent, total, language, provider: o.provider, model }
}

/** `${account}\u0000${kind}\u0000${id | today.from | ''}`; used by main (row key, job target) and the store. */
export function digestKey(request: DigestRequest): string {
  const { source } = request
  const tail =
    source.kind === 'folder' || source.kind === 'feed'
      ? source.id
      : source.kind === 'today'
        ? (request.today?.from ?? '')
        : ''
  return `${request.account}\u0000${source.kind}\u0000${tail}`
}
