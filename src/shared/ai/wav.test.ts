import { describe, expect, it } from 'vitest'
import { wavSeconds } from './wav'

interface Opts {
  rate?: number
  channels?: number
  bits?: number
  format?: number
  dataSize?: number
  fmtSize?: number
  extra?: Uint8Array
  extraBefore?: boolean
}

function chunk(id: string, body: Uint8Array, declared = body.length): Uint8Array {
  const pad = body.length % 2
  const out = new Uint8Array(8 + body.length + pad)
  const v = new DataView(out.buffer)
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i)
  v.setUint32(4, declared, true)
  out.set(body, 8)
  return out
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Builds a WAV of `seconds` seconds of silence. */
function makeWav(seconds: number, o: Opts = {}): Uint8Array {
  const rate = o.rate ?? 24000
  const fmt = new Uint8Array(o.fmtSize ?? 16)
  const fv = new DataView(fmt.buffer)
  if (fmt.length >= 16) {
    fv.setUint16(0, o.format ?? 1, true)
    fv.setUint16(2, o.channels ?? 1, true)
    fv.setUint32(4, rate, true)
    fv.setUint16(14, o.bits ?? 16, true)
  }
  const samples = Math.round(seconds * 24000)
  const data = new Uint8Array(samples * 2)
  const parts = [chunk('fmt ', fmt)]
  if (o.extra && o.extraBefore !== false) parts.push(chunk('LIST', o.extra))
  parts.push(chunk('data', data, o.dataSize ?? data.length))
  const body = join(parts)
  const head = new Uint8Array(12)
  head.set([0x52, 0x49, 0x46, 0x46])
  new DataView(head.buffer).setUint32(4, body.length + 4, true)
  head.set([0x57, 0x41, 0x56, 0x45], 8)
  return join([head, body])
}

describe('wavSeconds', () => {
  it('returns the duration of a 24 kHz mono 16-bit PCM file', () => {
    expect(wavSeconds(makeWav(1))).toBe(1)
    expect(wavSeconds(makeWav(2.5))).toBe(2.5)
  })

  it('walks past extra chunks, including odd-sized padded ones', () => {
    expect(wavSeconds(makeWav(1, { extra: new Uint8Array(7) }))).toBe(1)
    expect(wavSeconds(makeWav(1, { extra: new Uint8Array(10) }))).toBe(1)
  })

  it('accepts a longer fmt chunk', () => {
    expect(wavSeconds(makeWav(1, { fmtSize: 18 }))).toBe(1)
  })

  it('accepts trailing bytes after the data chunk', () => {
    const w = makeWav(1)
    expect(wavSeconds(join([w, new Uint8Array(5)]))).toBe(1)
  })

  it.each([
    ['wrong rate', { rate: 44100 }],
    ['stereo', { channels: 2 }],
    ['8-bit', { bits: 8 }],
    ['float format', { format: 3 }],
    ['short fmt chunk', { fmtSize: 14 }],
    ['data longer than file', { dataSize: 1_000_000 }],
    ['streaming data length', { dataSize: 0xffffffff }]
  ] as [string, Opts][])('returns null for %s', (_n, o) => {
    expect(wavSeconds(makeWav(1, o))).toBeNull()
  })

  it('returns null for zero samples', () => {
    expect(wavSeconds(makeWav(0))).toBeNull()
  })

  it('returns null for non-WAV and tiny input', () => {
    expect(wavSeconds(new Uint8Array(0))).toBeNull()
    expect(wavSeconds(new Uint8Array(43))).toBeNull()
    expect(wavSeconds(new Uint8Array(100))).toBeNull()
    const w = makeWav(1)
    w[8] = 0x58
    expect(wavSeconds(w)).toBeNull()
    const r = makeWav(1)
    r[0] = 0x58
    expect(wavSeconds(r)).toBeNull()
  })

  it('returns null with no data chunk', () => {
    const w = makeWav(1)
    expect(wavSeconds(w.subarray(0, 44 - 8))).toBeNull()
    const noData = join([w.subarray(0, 36), chunk('junk', new Uint8Array(20))])
    expect(wavSeconds(noData)).toBeNull()
  })

  it('never throws on random or truncated bytes', () => {
    let s = 123456789
    const next = (): number => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0
      return s
    }
    const valid = makeWav(0.01)
    for (let i = 0; i < 2000; i++) {
      const len = next() % 120
      const rnd = new Uint8Array(len)
      for (let j = 0; j < len; j++) rnd[j] = next() & 0xff
      expect(() => wavSeconds(rnd)).not.toThrow()
      expect(() => wavSeconds(valid.subarray(0, next() % (valid.length + 1)))).not.toThrow()
      const mut = valid.slice()
      for (let k = 0; k < 4; k++) mut[next() % mut.length] = next() & 0xff
      const r = wavSeconds(mut)
      expect(r === null || r > 0).toBe(true)
    }
  })
})
