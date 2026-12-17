// Duration of a 24 kHz, mono, 16-bit PCM WAV file, or null for anything else.
// Pure and total: it never throws, whatever the bytes are.

const RATE = 24000
const CHANNELS = 1
const BITS = 16
const MIN_BYTES = 44

const tag = (b: Uint8Array, at: number, s: string): boolean => {
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false
  return true
}

const u16 = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8)
const u32 = (b: Uint8Array, at: number): number =>
  (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0

export function wavSeconds(bytes: Uint8Array): number | null {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length < MIN_BYTES) return null
    if (!tag(bytes, 0, 'RIFF') || !tag(bytes, 8, 'WAVE')) return null
    let formatOk = false
    let pos = 12
    while (pos + 8 <= bytes.length) {
      const size = u32(bytes, pos + 4)
      const body = pos + 8
      if (tag(bytes, pos, 'fmt ')) {
        if (size < 16 || body + 16 > bytes.length) return null
        const ok =
          u16(bytes, body) === 1 &&
          u16(bytes, body + 2) === CHANNELS &&
          u32(bytes, body + 4) === RATE &&
          u16(bytes, body + 14) === BITS
        if (!ok) return null
        formatOk = true
      } else if (tag(bytes, pos, 'data')) {
        if (!formatOk) return null
        if (size > bytes.length - body) return null
        const samples = Math.floor(size / 2)
        return samples > 0 ? samples / RATE : null
      }
      pos = body + size + (size % 2)
    }
    return null
  } catch {
    return null
  }
}
