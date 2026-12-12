import type { RefreshPrefs } from '@shared/types'
import type { MessageKey, Translate } from '@shared/i18n/translate'
import { MAX_CRON_LENGTH } from '@shared/refresh'
import { englishT } from './englishT'

const FIELDS: readonly { key: MessageKey; min: number; max: number }[] = [
  { key: 'cron.fields.minute', min: 0, max: 59 },
  { key: 'cron.fields.hour', min: 0, max: 23 },
  { key: 'cron.fields.day', min: 1, max: 31 },
  { key: 'cron.fields.month', min: 1, max: 12 },
  { key: 'cron.fields.weekday', min: 0, max: 7 }
]

export type CronCheck = { ok: true } | { ok: false; error: string }

function checkPart(part: string, min: number, max: number): 'range' | 'shape' | null {
  const [base, step] = part.split('/')
  if (step !== undefined && (!/^\d+$/.test(step) || Number(step) === 0)) return 'shape'
  if (base === '*') return null
  const range = base.split('-')
  if (range.length > 2 || !range.every((n) => /^\d+$/.test(n))) return 'shape'
  const nums = range.map(Number)
  if (nums.some((n) => n < min || n > max)) return 'range'
  if (nums.length === 2 && nums[0] > nums[1]) return 'shape'
  return null
}

/** Validates a standard five-field cron expression and explains the first problem found. */
export function validateCron(expr: string, t: Translate = englishT): CronCheck {
  const trimmed = expr.trim()
  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (parts.length !== 5) return { ok: false, error: t('cron.shape') }
  if (trimmed.length > MAX_CRON_LENGTH) {
    // Main keeps no schedule this long, so say it is not valid cron, naming the longest field.
    const i = parts.reduce((best, p, n) => (p.length > parts[best].length ? n : best), 0)
    const value = parts[i].length > 24 ? `${parts[i].slice(0, 24)}…` : parts[i]
    return { ok: false, error: t('cron.syntax', { field: t(FIELDS[i].key), value }) }
  }
  for (let i = 0; i < 5; i++) {
    const { key, min, max } = FIELDS[i]
    for (const piece of parts[i].split(',')) {
      const problem = checkPart(piece, min, max)
      if (problem === 'range')
        return { ok: false, error: t('cron.range', { field: t(key), min, max }) }
      if (problem === 'shape')
        return { ok: false, error: t('cron.syntax', { field: t(key), value: parts[i] }) }
    }
  }
  return { ok: true }
}

export const INTERVAL_OPTIONS = [15, 30, 60, 120, 360, 720, 1440] as const

export function describeInterval(minutes: number, t: Translate = englishT): string {
  if (minutes < 60) return t('cron.everyMinutes', { count: minutes })
  if (minutes === 60) return t('cron.everyHour')
  if (minutes === 1440) return t('cron.daily')
  return t('cron.everyHours', { count: minutes / 60 })
}

export function describeSchedule(refresh: RefreshPrefs, t: Translate = englishT): string {
  if (refresh.mode === 'manual') return t('cron.manual')
  if (refresh.mode === 'cron') return t('cron.custom', { cron: refresh.cron.trim() })
  return describeInterval(refresh.intervalMinutes, t)
}
