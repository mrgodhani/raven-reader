// Small helpers the four adapters share. Pure.
import type { CodedError } from '../../../shared/errors'

export type Json = Record<string, unknown>

export function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The event's data as an object, or null when it isn't one. */
export function parseData(data: string): Json | null {
  try {
    const value: unknown = JSON.parse(data)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

export const asString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

export const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined

/** An ISO time from a Unix time in seconds, or from an ISO string. */
export function isoFrom(value: unknown): string | undefined {
  const date =
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? new Date(value * 1000)
      : typeof value === 'string'
        ? new Date(value)
        : null
  return date && !Number.isNaN(date.getTime()) && date.getTime() > 0
    ? date.toISOString()
    : undefined
}

export const httpError = (status: number): CodedError => ({ code: 'http', status })

/** Provider wording for "this input is too long for the model". Only used to pick a code. */
export const TOO_LONG =
  /prompt is too long|too long|context[ _]length|maximum context|exceeds? the (maximum|max)|token count|too many tokens|request too large/i

/** Provider wording for "out of credit". Only used to pick a code. */
export const OUT_OF_CREDIT =
  /credit balance|billing|insufficient[ _](quota|credits|funds)|spend(ing)? limit|usage limits?|exceeded your current quota/i

/** A newest-first order by creation time, leaving models with no time where they were. */
export function newestFirst<T extends { createdAt?: string }>(models: T[]): T[] {
  if (!models.every((m) => m.createdAt)) return models
  return [...models].sort((a, b) => (b.createdAt as string).localeCompare(a.createdAt as string))
}
