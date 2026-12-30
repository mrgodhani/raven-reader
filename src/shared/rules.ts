// Rules the reader writes to hide, mark read or favourite articles (spec/SPEC-rules.md). Pure and
// shared: SQLite, the sync engine, the in-memory library and the editor all use this one matcher.
import { normalizeText } from './text'

export type RuleField = 'title' | 'text' | 'author'
export type RuleTest = 'word' | 'contains' | 'not-word'
export type RuleAction = 'hide' | 'read' | 'favourite'

export interface RuleCondition {
  /** `text` is the title or the excerpt. Article bodies are never matched. */
  field: RuleField
  test: RuleTest
  value: string
}

export interface Rule {
  id: string
  /** Empty when the reader gave none; the interface then shows the conditions. */
  name: string
  enabled: boolean
  match: 'all' | 'any'
  action: RuleAction
  conditions: RuleCondition[]
  /** Null: every feed of every account. Empty only on a rule that is off, once its feeds have gone. */
  feedIds: string[] | null
  createdAt: string
}

/** A rule with how many articles it hides now. */
export interface RuleRow {
  rule: Rule
  hidden: number
}

export interface RulePreview {
  /** Articles since the asked date that the rule matches, of `total` in the feeds it applies to. */
  matched: number
  total: number
  /** The newest few it matches. */
  samples: { id: string; feedId: string; title: string }[]
}

/** What a rule reads of an article. */
export interface RuleSubject {
  feedId: string
  title: string
  summary: string
  author?: string | null
}

export const RULE_FIELDS: readonly RuleField[] = ['title', 'text', 'author']
export const RULE_TESTS: readonly RuleTest[] = ['word', 'contains', 'not-word']
export const RULE_ACTIONS: readonly RuleAction[] = ['hide', 'read', 'favourite']

export const MAX_RULES = 100
export const MAX_CONDITIONS = 20
export const MAX_RULE_NAME = 80
export const MAX_RULE_VALUE = 200
export const PREVIEW_SAMPLES = 5
const MAX_ID = 512
const MAX_FEEDS = 10_000

// ---- Matching ----

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()
const ASCII = /^[\x20-\x7e]*$/
/** Case, accents and runs of white space don't count. Plain ASCII skips the slow normalisation. */
const fold = (text: string): string =>
  ASCII.test(text) ? flat(text.toLowerCase()) : flat(normalizeText(text))

const WORD = /[\p{L}\p{N}]/u
/** Scripts written without spaces, where a letter next to another says nothing about words. */
const SPACELESS =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/u

const joins = (char: string): boolean => WORD.test(char) && !SPACELESS.test(char)
/** The whole character before `i`, which may be a surrogate pair; '' at the start. */
const before = (text: string, i: number): string =>
  [...text.slice(Math.max(0, i - 2), i)].pop() ?? ''
const after = (text: string, i: number): string =>
  i < text.length ? String.fromCodePoint(text.codePointAt(i)!) : ''

/**
 * Finds `needle` where no letter or number of its own script runs against it. What its own ends
 * need is worked out once, because a rule is tried on every article in the library.
 */
function wordFinder(needle: string): (text: string) => boolean {
  const startJoins = joins(after(needle, 0))
  const endJoins = joins(before(needle, needle.length))
  return (text) => {
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
      const isRunOn =
        (startJoins && joins(before(text, i))) ||
        (endJoins && joins(after(text, i + needle.length)))
      if (!isRunOn) return true
    }
    return false
  }
}

type Folded = Record<RuleField, () => string[]>

/** Each field folded at most once, and only if a rule asks: most ask for the title alone. */
function foldSubject(subject: RuleSubject): Folded {
  let title: string[] | undefined
  let text: string[] | undefined
  let author: string[] | undefined
  const ofTitle = (): string[] => (title ??= [fold(subject.title)])
  return {
    title: ofTitle,
    // Kept apart, so a phrase can't run from the title into the excerpt.
    text: () => (text ??= [...ofTitle(), fold(subject.summary)]),
    author: () => (author ??= [fold(subject.author ?? '')])
  }
}

type Matcher = (feedId: string, folded: Folded) => boolean

function compile(rule: Rule): Matcher {
  const feeds = rule.feedIds === null ? null : new Set(rule.feedIds)
  const tests = rule.conditions.map(({ field, test, value }) => {
    const needle = fold(value)
    const isIn = test === 'contains' ? (t: string) => t.includes(needle) : wordFinder(needle)
    const wanted = test !== 'not-word'
    return (folded: Folded) => folded[field]().some(isIn) === wanted
  })
  return (feedId, folded) =>
    (feeds === null || feeds.has(feedId)) &&
    (rule.match === 'all' ? tests.every((t) => t(folded)) : tests.some((t) => t(folded)))
}

/** Whether the rule matches, on or off. */
export function matchesRule(rule: Rule, subject: RuleSubject): boolean {
  return compile(rule)(subject.feedId, foldSubject(subject))
}

/** One rule, ready for many articles. */
export function ruleMatcher(rule: Rule): (subject: RuleSubject) => boolean {
  const matches = compile(rule)
  return (subject) => matches(subject.feedId, foldSubject(subject))
}

export interface CompiledRules {
  /** The oldest enabled Hide rule that matches, or null. Favourites are the caller's to let through. */
  hiddenBy(subject: RuleSubject): string | null
  /** What the enabled rules do to an article that has just arrived. */
  arrival(subject: RuleSubject): { read: boolean; favourite: boolean }
}

const oldestFirst = (a: Rule, b: Rule): number =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

export function compileRules(rules: readonly Rule[]): CompiledRules {
  const of = (action: RuleAction): { id: string; matches: Matcher }[] =>
    rules
      .filter((r) => r.enabled && r.action === action)
      .sort(oldestFirst)
      .map((r) => ({ id: r.id, matches: compile(r) }))
  const hide = of('hide')
  const read = of('read')
  const favourite = of('favourite')
  return {
    hiddenBy(subject) {
      if (hide.length === 0) return null
      const folded = foldSubject(subject)
      return hide.find((r) => r.matches(subject.feedId, folded))?.id ?? null
    },
    arrival(subject) {
      if (read.length + favourite.length === 0) return { read: false, favourite: false }
      const folded = foldSubject(subject)
      const any = (list: typeof read): boolean =>
        list.some((r) => r.matches(subject.feedId, folded))
      return { read: any(read), favourite: any(favourite) }
    }
  }
}

// ---- Validation ----

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | null =>
  allowed.find((a) => a === value) ?? null

function parseCondition(value: unknown): RuleCondition | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const field = oneOf(RULE_FIELDS, raw.field)
  const test = oneOf(RULE_TESTS, raw.test)
  if (!field || !test || typeof raw.value !== 'string') return null
  const text = flat(raw.value)
  // Folding can leave nothing (accents alone), and nothing is found in every article.
  return text.length <= MAX_RULE_VALUE && fold(text) ? { field, test, value: text } : null
}

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID

/** A usable rule rebuilt from known fields, or null. The editor and main both decide with it. */
export function parseRule(value: unknown): Rule | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const { id, name, enabled, conditions, feedIds, createdAt } = raw
  const match = oneOf(['all', 'any'] as const, raw.match)
  const action = oneOf(RULE_ACTIONS, raw.action)
  if (!isId(id) || !match || !action || typeof enabled !== 'boolean') return null
  if (typeof name !== 'string' || flat(name).length > MAX_RULE_NAME) return null
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) return null
  if (!Array.isArray(conditions) || !conditions.length || conditions.length > MAX_CONDITIONS)
    return null
  const parsed = conditions.map(parseCondition)
  if (!parsed.every((c) => c !== null)) return null
  if (feedIds !== null) {
    if (!Array.isArray(feedIds) || feedIds.length > MAX_FEEDS || !feedIds.every(isId)) return null
    if (enabled && feedIds.length === 0) return null
  }
  return {
    id,
    name: flat(name),
    enabled,
    match,
    action,
    conditions: parsed,
    feedIds: feedIds === null ? null : [...new Set(feedIds)],
    createdAt: new Date(createdAt).toISOString()
  }
}

/** The rule once these feeds have gone. With none of its feeds left it goes off, never wider. */
export function withoutFeeds(rule: Rule, gone: ReadonlySet<string>): Rule {
  if (rule.feedIds === null || !rule.feedIds.some((id) => gone.has(id))) return rule
  const feedIds = rule.feedIds.filter((id) => !gone.has(id))
  return { ...rule, feedIds, enabled: rule.enabled && feedIds.length > 0 }
}
