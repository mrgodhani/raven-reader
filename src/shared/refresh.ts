// When refresh runs next. Pure, so the main process, the renderer's dev:web driver and tests share it.
import type { RefreshPrefs } from './types'

export const DEFAULT_INTERVAL_MINUTES = 30

export const DEFAULT_REFRESH_PREFS: RefreshPrefs = {
  mode: 'interval',
  intervalMinutes: 30,
  cron: '0 7 * * *',
  keepRunning: true
}

const MODES: readonly RefreshPrefs['mode'][] = ['interval', 'cron', 'manual']
const MAX_INTERVAL_MINUTES = 31 * 24 * 60
/** Longest cron expression kept; Settings stops a longer one too. */
export const MAX_CRON_LENGTH = 120

/** Repairs one field at a time: whatever isn't usable falls back to the default. */
export function repairRefreshPrefs(value: unknown): RefreshPrefs {
  const o = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const interval =
    typeof o.intervalMinutes === 'number' && Number.isFinite(o.intervalMinutes)
      ? Math.round(o.intervalMinutes)
      : NaN
  return {
    mode: MODES.includes(o.mode as RefreshPrefs['mode'])
      ? (o.mode as RefreshPrefs['mode'])
      : DEFAULT_REFRESH_PREFS.mode,
    intervalMinutes:
      interval >= 1 && interval <= MAX_INTERVAL_MINUTES
        ? interval
        : DEFAULT_REFRESH_PREFS.intervalMinutes,
    cron:
      typeof o.cron === 'string' && o.cron.trim().length > 0 && o.cron.length <= MAX_CRON_LENGTH
        ? o.cron.trim()
        : DEFAULT_REFRESH_PREFS.cron,
    keepRunning:
      typeof o.keepRunning === 'boolean' ? o.keepRunning : DEFAULT_REFRESH_PREFS.keepRunning
  }
}

interface CronSchedule {
  minutes: number[]
  hours: number[]
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  /** Day of month and weekday are both restricted: standard cron matches on either. */
  dayOrWeekday: boolean
}

const LIMITS = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7]
] as const

function expand(field: string, min: number, max: number): number[] | null {
  const out = new Set<number>()
  for (const piece of field.split(',')) {
    const [base, stepText, ...extra] = piece.split('/')
    if (extra.length) return null
    let step = 1
    if (stepText !== undefined) {
      if (!/^\d+$/.test(stepText) || Number(stepText) === 0) return null
      step = Number(stepText)
    }
    let from: number
    let to: number
    if (base === '*') {
      from = min
      to = max
    } else {
      const range = base.split('-')
      if (range.length > 2 || !range.every((n) => /^\d+$/.test(n))) return null
      from = Number(range[0])
      // A bare number with a step ("5/10") runs to the end of the field.
      to = range.length === 2 ? Number(range[1]) : stepText !== undefined ? max : from
      if (from > to) return null
    }
    if (from < min || to > max) return null
    for (let n = from; n <= to; n += step) out.add(n)
  }
  return [...out].sort((a, b) => a - b)
}

/** Parses a five-field cron expression; null when it isn't one. */
export function parseCron(expr: string): CronSchedule | null {
  const parts = expr.trim().split(/\s+/).filter(Boolean)
  if (parts.length !== 5) return null
  const fields = parts.map((p, i) => expand(p, LIMITS[i][0], LIMITS[i][1]))
  if (fields.some((f) => f === null)) return null
  const [minutes, hours, days, months, weekdays] = fields as number[][]
  return {
    minutes,
    hours,
    days: new Set(days),
    months: new Set(months),
    // 7 is Sunday, like 0.
    weekdays: new Set(weekdays.map((d) => d % 7)),
    dayOrWeekday: parts[2] !== '*' && parts[4] !== '*'
  }
}

/** The prefs as they will run: an unusable cron or interval falls back to the default interval. */
export function effectivePrefs(prefs: RefreshPrefs): { prefs: RefreshPrefs; fellBack: boolean } {
  const fallback = {
    ...prefs,
    mode: 'interval' as const,
    intervalMinutes: DEFAULT_INTERVAL_MINUTES
  }
  if (prefs.mode === 'cron' && !parseCron(prefs.cron)) return { prefs: fallback, fellBack: true }
  if (prefs.mode === 'interval' && !(prefs.intervalMinutes > 0)) {
    return { prefs: fallback, fellBack: false }
  }
  return { prefs, fellBack: false }
}

function dayMatches(c: CronSchedule, date: Date): boolean {
  if (!c.months.has(date.getMonth() + 1)) return false
  const dom = c.days.has(date.getDate())
  const dow = c.weekdays.has(date.getDay())
  return c.dayOrWeekday ? dom || dow : dom && dow
}

/** The first local time strictly after `from` that matches, or null within five years. */
function nextCronMatch(c: CronSchedule, from: Date): Date | null {
  for (let offset = 0; offset < 366 * 5; offset++) {
    const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset)
    if (!dayMatches(c, day)) continue
    let best: Date | null = null
    for (const h of c.hours) {
      for (const m of c.minutes) {
        const candidate = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m)
        // A time inside a spring-forward gap rolls to another hour: that time doesn't exist, skip it.
        if (candidate.getHours() !== h || candidate.getMinutes() !== m) continue
        if (candidate > from && (!best || candidate < best)) best = candidate
      }
    }
    if (best) return best
  }
  return null
}

/** When the next scheduled run is due, or null when nothing is scheduled (manual). */
export function nextRunAt(prefs: RefreshPrefs, from: Date, lastRunAt: Date | null): Date | null {
  const { prefs: p } = effectivePrefs(prefs)
  if (p.mode === 'manual') return null
  if (p.mode === 'cron') return nextCronMatch(parseCron(p.cron)!, from)
  if (!lastRunAt) return from
  const due = new Date(lastRunAt.getTime() + p.intervalMinutes * 60_000)
  return due > from ? due : from
}

/** Whether a run should start as the app opens: overdue, or a scheduled time passed while closed. */
export function isDueAtLaunch(prefs: RefreshPrefs, now: Date, lastRunAt: Date | null): boolean {
  const { prefs: p } = effectivePrefs(prefs)
  if (p.mode === 'manual') return false
  if (!lastRunAt) return true
  if (p.mode === 'interval')
    return now.getTime() - lastRunAt.getTime() >= p.intervalMinutes * 60_000
  const missed = nextCronMatch(parseCron(p.cron)!, lastRunAt)
  return missed !== null && missed <= now
}
