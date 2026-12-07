// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  MAX_ARTICLE_ID,
  SUMMARY_MAX_OUTPUT_TOKENS,
  parseArticleId,
  parseSummaryArgs,
  parseSummaryMeta
} from './summary'
import { MAX_MODEL_ID_LENGTH } from './types'

describe('constants', () => {
  it('match the contract', () => {
    expect(SUMMARY_MAX_OUTPUT_TOKENS).toBe(4_000)
    expect(MAX_ARTICLE_ID).toBe(500)
  })
})

describe('parseSummaryArgs', () => {
  it('accepts a good shape and drops extra fields', () => {
    expect(
      parseSummaryArgs({ articleId: 'f:1', text: 'full', language: 'de', extra: 1, key: 'sk' })
    ).toEqual({ articleId: 'f:1', text: 'full', language: 'de' })
    expect(parseSummaryArgs({ articleId: 'f:1', text: 'feed', language: 'article' })).toEqual({
      articleId: 'f:1',
      text: 'feed',
      language: 'article'
    })
  })
  it.each([
    ['not an object', 'x'],
    ['null', null],
    ['an array', []],
    ['no id', { text: 'feed', language: 'article' }],
    ['empty id', { articleId: '', text: 'feed', language: 'article' }],
    ['numeric id', { articleId: 3, text: 'feed', language: 'article' }],
    ['long id', { articleId: 'a'.repeat(501), text: 'feed', language: 'article' }],
    ['bad text', { articleId: 'a', text: 'both', language: 'article' }],
    ['bad language', { articleId: 'a', text: 'feed', language: 'xx-nope' }],
    ['no language', { articleId: 'a', text: 'feed' }]
  ])('rejects %s', (_n, value) => {
    expect(parseSummaryArgs(value)).toBeNull()
  })
  it('accepts an id of exactly 500 characters', () => {
    const articleId = 'a'.repeat(500)
    expect(parseSummaryArgs({ articleId, text: 'feed', language: 'article' })?.articleId).toBe(
      articleId
    )
  })
})

describe('parseSummaryMeta', () => {
  const good = {
    text: 'full',
    trimmed: true,
    provider: 'anthropic',
    model: 'm-1',
    language: 'article'
  }
  it('accepts a good shape and drops extra fields', () => {
    expect(parseSummaryMeta({ ...good, extra: 1 })).toEqual(good)
  })
  it.each([
    ['not an object', 3],
    ['bad text', { ...good, text: 'x' }],
    ['non-boolean trimmed', { ...good, trimmed: 'yes' }],
    ['missing trimmed', { ...good, trimmed: undefined }],
    ['unknown provider', { ...good, provider: 'nope' }],
    ['empty model', { ...good, model: '' }],
    ['long model', { ...good, model: 'm'.repeat(MAX_MODEL_ID_LENGTH + 1) }],
    ['non-string model', { ...good, model: 5 }],
    ['bad language', { ...good, language: 'zz' }]
  ])('rejects %s', (_n, value) => {
    expect(parseSummaryMeta(value)).toBeNull()
  })
})

describe('parseArticleId', () => {
  it('returns a good id', () => {
    expect(parseArticleId('f:abc')).toBe('f:abc')
  })
  it.each([[''], [null], [7], ['a'.repeat(501)], [{}]])('rejects %j', (v) => {
    expect(parseArticleId(v)).toBeNull()
  })
})
