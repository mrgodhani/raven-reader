import type { RefreshPrefs } from '@shared/types'

const FIELDS = [
  { name: 'Minute', min: 0, max: 59 },
  { name: 'Hour', min: 0, max: 23 },
  { name: 'Day', min: 1, max: 31 },
  { name: 'Month', min: 1, max: 12 },
  { name: 'Weekday', min: 0, max: 7 }
] as const

export type CronCheck = { ok: true } | { ok: false; error: string }

const SHAPE = 'Use five fields: minute hour day month weekday.'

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
export function validateCron(expr: string): CronCheck {
  const parts = expr.trim().split(/\s+/).filter(Boolean)
  if (parts.length !== 5) return { ok: false, error: SHAPE }
  for (let i = 0; i < 5; i++) {
    const { name, min, max } = FIELDS[i]
    for (const piece of parts[i].split(',')) {
      const problem = checkPart(piece, min, max)
      if (problem === 'range')
        return { ok: false, error: `${name} must be between ${min} and ${max}.` }
      if (problem === 'shape')
        return { ok: false, error: `${name} “${parts[i]}” isn’t valid cron syntax.` }
    }
  }
  return { ok: true }
}

export const INTERVAL_OPTIONS = [15, 30, 60, 120, 360, 720, 1440] as const

export function describeInterval(minutes: number): string {
  if (minutes < 60) return `Every ${minutes} minutes`
  if (minutes === 60) return 'Every hour'
  if (minutes === 1440) return 'Once a day'
  return `Every ${minutes / 60} hours`
}

export function describeSchedule(refresh: RefreshPrefs): string {
  if (refresh.mode === 'manual') return 'Manual refresh only'
  if (refresh.mode === 'cron') return `Custom schedule (${refresh.cron.trim()})`
  return describeInterval(refresh.intervalMinutes)
}
