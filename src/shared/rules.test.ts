import { describe, expect, it } from 'vitest'
import {
  MAX_CONDITIONS,
  MAX_RULE_NAME,
  MAX_RULE_VALUE,
  compileRules,
  matchesRule,
  parseRule,
  type Rule,
  type RuleCondition,
  type RuleSubject
} from './rules'

const rule = (over: Partial<Rule> = {}): Rule => ({
  id: 'r1',
  name: '',
  enabled: true,
  match: 'all',
  action: 'hide',
  conditions: [{ field: 'title', test: 'word', value: 'sponsored' }],
  feedIds: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over
})
const subject = (over: Partial<RuleSubject> = {}): RuleSubject => ({
  feedId: 'f1',
  title: '',
  summary: '',
  ...over
})
const when = (condition: RuleCondition, over: Partial<RuleSubject>): boolean =>
  matchesRule(rule({ conditions: [condition] }), subject(over))
const titled = (test: RuleCondition['test'], value: string, title: string): boolean =>
  when({ field: 'title', test, value }, { title })

describe('has the word or phrase', () => {
  it.each([
    ['AI', 'AI, explained', true],
    ['AI', 'What next for (AI)?', true],
    ['ai', 'The AI', true],
    ['AI', 'He said so', false],
    ['AI', 'Training day', false],
    ['AI', 'He said AI', true], // a later occurrence counts when the first is inside a word
    ['AI', 'AI2 released', false],
    ['cafe', 'Le Café ouvre', true],
    ['Café', 'the cafe opens', true],
    ['black friday', 'Best Black   Friday deals', true],
    ['black friday', 'Black, Friday', false],
    ['C++', 'Learn C++ today', true],
    ['a.c', 'abc', false],
    ['.*', 'anything', false],
    ['спорт', 'Новости: спорт', true],
    ['спорт', 'спортивный', false],
    ['رياضة', 'أخبار رياضة اليوم', true],
    ['رياض', 'أخبار رياضة', false],
    ['広告', 'これは広告です', true],
    ['データ', 'ビッグデータの話', true],
    ['โฆษณา', 'นี่คือโฆษณาใหม่', true],
    // Latin beside a script written without spaces is still a whole word.
    ['AI', '生成AIの未来', true],
    ['AI', '生成FAIの未来', false],
    ['𝒳', '𝒳𝒴', false]
  ])('%s in “%s”: %s', (value, title, expected) => {
    expect(titled('word', value, title)).toBe(expected)
  })
})

describe('the other tests and fields', () => {
  it('contains matches inside words', () => {
    expect(titled('contains', 'crypto', 'Cryptocurrency falls')).toBe(true)
    expect(titled('contains', 'crypto', 'Encryption')).toBe(false)
  })

  it('doesn’t have is the opposite of has', () => {
    expect(titled('not-word', 'AI', 'He said so')).toBe(true)
    expect(titled('not-word', 'AI', 'The AI')).toBe(false)
  })

  it('reads the title or the excerpt, never a phrase across the two', () => {
    const c = (test: RuleCondition['test'], value: string): RuleCondition => ({
      field: 'text',
      test,
      value
    })
    const article = { title: 'Big black', summary: 'Friday deals' }
    expect(when(c('word', 'black'), article)).toBe(true)
    expect(when(c('word', 'deals'), article)).toBe(true)
    expect(when(c('word', 'black friday'), article)).toBe(false)
    expect(when(c('not-word', 'deals'), article)).toBe(false)
    expect(when(c('not-word', 'cat'), article)).toBe(true)
    expect(when({ field: 'title', test: 'word', value: 'deals' }, article)).toBe(false)
  })

  it('treats a missing author as empty text', () => {
    expect(when({ field: 'author', test: 'word', value: 'Ann' }, { author: 'Ann Lee' })).toBe(true)
    expect(when({ field: 'author', test: 'word', value: 'Ann' }, {})).toBe(false)
    expect(when({ field: 'author', test: 'not-word', value: 'Ann' }, {})).toBe(true)
  })
})

describe('a rule', () => {
  const two: RuleCondition[] = [
    { field: 'title', test: 'word', value: 'one' },
    { field: 'title', test: 'word', value: 'two' }
  ]

  it('needs all of its conditions, or any', () => {
    const only = subject({ title: 'one' })
    expect(matchesRule(rule({ conditions: two }), only)).toBe(false)
    expect(matchesRule(rule({ conditions: two, match: 'any' }), only)).toBe(true)
    expect(matchesRule(rule({ conditions: two }), subject({ title: 'one two' }))).toBe(true)
  })

  it('applies to every feed, to chosen feeds, or to none', () => {
    const a = subject({ title: 'sponsored' })
    expect(matchesRule(rule({ feedIds: ['f1', 'f2'] }), a)).toBe(true)
    expect(matchesRule(rule({ feedIds: ['f2'] }), a)).toBe(false)
    expect(matchesRule(rule({ feedIds: [] }), a)).toBe(false)
  })
})

describe('compileRules', () => {
  const article = subject({ title: 'sponsored' })

  it('names the oldest enabled Hide rule that matches', () => {
    const newer = rule({ id: 'a', createdAt: '2026-12-02T00:00:00.000Z' })
    const older = rule({ id: 'b' })
    expect(compileRules([newer, older]).hiddenBy(article)).toBe('b')
    expect(compileRules([newer, { ...older, enabled: false }]).hiddenBy(article)).toBe('a')
    expect(compileRules([rule({ action: 'read' })]).hiddenBy(article)).toBeNull()
    expect(compileRules([older]).hiddenBy(subject({ title: 'other' }))).toBeNull()
  })

  it('says what to do with a new article, all matching rules together', () => {
    const read = rule({ action: 'read' })
    const favourite = rule({ id: 'r2', action: 'favourite' })
    expect(compileRules([read, favourite]).arrival(article)).toEqual({
      read: true,
      favourite: true
    })
    expect(compileRules([{ ...read, enabled: false }, rule()]).arrival(article)).toEqual({
      read: false,
      favourite: false
    })
  })
})

describe('parseRule', () => {
  it('rebuilds a good rule from known fields, trimmed', () => {
    const raw = {
      ...rule({ name: '  Ads ', feedIds: ['f1', 'f1', 'f2'] }),
      conditions: [{ field: 'title', test: 'word', value: '  black   friday ', extra: 1 }],
      extra: true
    }
    expect(parseRule(raw)).toEqual(
      rule({
        name: 'Ads',
        feedIds: ['f1', 'f2'],
        conditions: [{ field: 'title', test: 'word', value: 'black friday' }]
      })
    )
  })

  const condition = rule().conditions[0]
  it('accepts each limit and refuses one past it', () => {
    const named = (n: number): unknown => ({ ...rule(), name: 'x'.repeat(n) })
    const valued = (n: number): unknown => ({
      ...rule(),
      conditions: [{ ...condition, value: 'x'.repeat(n) }]
    })
    const many = (n: number): unknown => ({
      ...rule(),
      conditions: Array.from({ length: n }, () => condition)
    })
    for (const [make, max] of [
      [named, MAX_RULE_NAME],
      [valued, MAX_RULE_VALUE],
      [many, MAX_CONDITIONS]
    ] as const) {
      expect(parseRule(make(max))).not.toBeNull()
      expect(parseRule(make(max + 1))).toBeNull()
    }
    expect(parseRule(many(0))).toBeNull()
  })

  it.each([
    ['not an object', null],
    ['an unknown action', { ...rule(), action: 'delete' }],
    ['an unknown match', { ...rule(), match: 'none' }],
    ['an unknown field', { ...rule(), conditions: [{ ...condition, field: 'body' }] }],
    ['an unknown test', { ...rule(), conditions: [{ ...condition, test: 'regex' }] }],
    ['a blank text', { ...rule(), conditions: [{ ...condition, value: '  ' }] }],
    ['a text that is only accents', { ...rule(), conditions: [{ ...condition, value: '\u0301' }] }],
    ['no feeds while on', { ...rule(), feedIds: [] }],
    ['a feed id that isn’t text', { ...rule(), feedIds: [1] }],
    ['an unreadable date', { ...rule(), createdAt: 'soon' }],
    ['no id', { ...rule(), id: '' }]
  ])('refuses %s', (_name, raw) => {
    expect(parseRule(raw)).toBeNull()
  })

  it('keeps a rule that is off and has no feeds left', () => {
    expect(parseRule(rule({ enabled: false, feedIds: [] }))).toMatchObject({ feedIds: [] })
  })
})
