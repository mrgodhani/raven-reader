import { describe, expect, it } from 'vitest'
import {
  digestKey,
  parseDigestArgs,
  parseDigestMeta,
  parseDigestRequest,
  MAX_DIGEST_ITEMS
} from './digest'

const today = { from: '2026-12-04T00:00:00.000Z', to: '2026-12-05T00:00:00.000Z' }

describe('parseDigestRequest', () => {
  it('accepts the five source shapes', () => {
    const sources = [
      { kind: 'all' },
      { kind: 'today' },
      { kind: 'favourites' },
      { kind: 'folder', id: 'f1' },
      { kind: 'feed', id: 'feed1' }
    ]
    for (const source of sources) {
      const r = parseDigestRequest({ account: 'local', source, today })
      expect(r).not.toBeNull()
      expect(r?.source).toEqual(source)
    }
  })

  it('accepts a sync account id and keeps today only for the Today source', () => {
    expect(parseDigestRequest({ account: 'miniflux', source: { kind: 'all' }, today })).toEqual({
      account: 'miniflux',
      source: { kind: 'all' }
    })
    expect(parseDigestRequest({ account: 'local', source: { kind: 'today' }, today })).toEqual({
      account: 'local',
      source: { kind: 'today' },
      today
    })
  })

  it('rebuilds from known fields only', () => {
    const r = parseDigestRequest({
      account: 'local',
      source: { kind: 'feed', id: 'x', extra: 1 },
      evil: true
    })
    expect(r).toEqual({ account: 'local', source: { kind: 'feed', id: 'x' } })
  })

  it.each([
    ['not an object', 'x'],
    ['null', null],
    ['empty account', { account: '', source: { kind: 'all' } }],
    ['long account', { account: 'a'.repeat(201), source: { kind: 'all' } }],
    ['non-string account', { account: 1, source: { kind: 'all' } }],
    ['nul in account', { account: 'a\u0000b', source: { kind: 'all' } }],
    ['unknown kind', { account: 'local', source: { kind: 'search' } }],
    ['missing source', { account: 'local' }],
    ['folder without id', { account: 'local', source: { kind: 'folder' } }],
    ['empty feed id', { account: 'local', source: { kind: 'feed', id: '' } }],
    ['long folder id', { account: 'local', source: { kind: 'folder', id: 'a'.repeat(201) } }],
    ['nul in id', { account: 'local', source: { kind: 'feed', id: 'a\u0000b' } }],
    ['Today without today', { account: 'local', source: { kind: 'today' } }],
    [
      'today unparseable',
      { account: 'local', source: { kind: 'today' }, today: { from: 'x', to: 'y' } }
    ],
    [
      'today from >= to',
      { account: 'local', source: { kind: 'today' }, today: { from: today.to, to: today.from } }
    ],
    [
      'today equal',
      { account: 'local', source: { kind: 'today' }, today: { from: today.from, to: today.from } }
    ],
    [
      'today too long',
      {
        account: 'local',
        source: { kind: 'today' },
        today: { from: today.from, to: today.to + ' '.repeat(40) }
      }
    ],
    [
      'today not strings',
      { account: 'local', source: { kind: 'today' }, today: { from: 1, to: 2 } }
    ]
  ])('rejects %s', (_name, value) => {
    expect(parseDigestRequest(value)).toBeNull()
  })
})

describe('parseDigestArgs', () => {
  const base = { account: 'local', source: { kind: 'all' } }
  it('accepts article and locale codes', () => {
    expect(parseDigestArgs({ ...base, language: 'article' })?.language).toBe('article')
    expect(parseDigestArgs({ ...base, language: 'de' })?.language).toBe('de')
  })
  it('rejects a bad or missing language and a bad request', () => {
    expect(parseDigestArgs({ ...base, language: 'xx' })).toBeNull()
    expect(parseDigestArgs({ ...base })).toBeNull()
    expect(parseDigestArgs({ account: '', source: { kind: 'all' }, language: 'de' })).toBeNull()
    expect(parseDigestArgs(null)).toBeNull()
  })
  it('requires today for Today and drops it elsewhere', () => {
    expect(parseDigestArgs({ ...base, source: { kind: 'today' }, language: 'de' })).toBeNull()
    expect(parseDigestArgs({ ...base, language: 'de', today })).toEqual({
      ...base,
      language: 'de'
    })
  })
})

describe('digestKey', () => {
  const req = (account: string, source: object, t?: object) =>
    parseDigestRequest({ account, source, today: t })!
  it('is stable and distinguishes account, source and day', () => {
    const a = req('local', { kind: 'feed', id: 'x' })
    expect(digestKey(a)).toBe(digestKey(req('local', { kind: 'feed', id: 'x' })))
    expect(digestKey(a)).toBe('local\u0000feed\u0000x')
    expect(digestKey(req('local', { kind: 'all' }))).toBe('local\u0000all\u0000')
    const keys = new Set([
      digestKey(a),
      digestKey(req('acct', { kind: 'feed', id: 'x' })),
      digestKey(req('local', { kind: 'folder', id: 'x' })),
      digestKey(req('local', { kind: 'feed', id: 'y' })),
      digestKey(req('local', { kind: 'all' })),
      digestKey(req('local', { kind: 'favourites' })),
      digestKey(req('local', { kind: 'today' }, today)),
      digestKey(
        req(
          'local',
          { kind: 'today' },
          {
            from: '2026-12-05T00:00:00.000Z',
            to: '2026-12-06T00:00:00.000Z'
          }
        )
      )
    ])
    expect(keys.size).toBe(8)
  })
  it('cannot be forged through an id containing NUL', () => {
    expect(
      parseDigestRequest({ account: 'local\u0000feed\u0000x', source: { kind: 'all' } })
    ).toBeNull()
  })
})

describe('parseDigestMeta', () => {
  const item = (n: number) => ({
    n,
    id: `f:${n}`,
    feedId: 'f',
    title: `T${n}`,
    publishedAt: '2026-12-04T10:00:00.000Z'
  })
  const meta = () => ({
    items: [item(1), item(2)],
    sent: 2,
    total: 5,
    language: 'article',
    provider: 'openai',
    model: 'm'
  })
  it('accepts a valid meta and rebuilds items', () => {
    const m = meta()
    m.items[0] = { ...item(1), extra: 'x' } as never
    const out = parseDigestMeta(m)
    expect(out).toEqual(meta())
    expect(out?.items[0]).not.toHaveProperty('extra')
  })
  it('accepts an empty items array and the cap', () => {
    expect(parseDigestMeta({ ...meta(), items: [] })).not.toBeNull()
    const many = Array.from({ length: MAX_DIGEST_ITEMS }, (_, i) => item(i + 1))
    expect(parseDigestMeta({ ...meta(), items: many })).not.toBeNull()
    expect(parseDigestMeta({ ...meta(), items: [...many, item(101)] })).toBeNull()
  })
  it.each([
    ['null', null],
    ['items not array', { ...meta(), items: 'x' }],
    ['bad n zero', { ...meta(), items: [item(0)] }],
    ['bad n fractional', { ...meta(), items: [item(1.5)] }],
    ['empty id', { ...meta(), items: [{ ...item(1), id: '' }] }],
    ['long id', { ...meta(), items: [{ ...item(1), id: 'a'.repeat(501) }] }],
    ['empty feedId', { ...meta(), items: [{ ...item(1), feedId: '' }] }],
    ['long feedId', { ...meta(), items: [{ ...item(1), feedId: 'a'.repeat(201) }] }],
    ['long title', { ...meta(), items: [{ ...item(1), title: 'a'.repeat(301) }] }],
    ['non-string title', { ...meta(), items: [{ ...item(1), title: 3 }] }],
    ['long publishedAt', { ...meta(), items: [{ ...item(1), publishedAt: 'a'.repeat(41) }] }],
    ['bad item among good', { ...meta(), items: [item(1), { ...item(2), n: -1 }] }],
    ['negative sent', { ...meta(), sent: -1 }],
    ['fractional total', { ...meta(), total: 1.5 }],
    ['bad language', { ...meta(), language: 'xx' }],
    ['bad provider', { ...meta(), provider: 'bing' }],
    ['empty model', { ...meta(), model: '' }],
    ['long model', { ...meta(), model: 'a'.repeat(201) }]
  ])('rejects %s', (_n, value) => {
    expect(parseDigestMeta(value)).toBeNull()
  })
})
